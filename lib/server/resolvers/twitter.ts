import type { ResolveSuccess, ResolvedItem } from "@/lib/shared/types";
import { ApiError } from "../errors";
import { API_UA, fetchJson } from "../safeFetch";

/**
 * X / Twitter.
 *
 * Posts are looked up through the FxTwitter API, with X's own embed
 * ("syndication") endpoint as a fallback if FxTwitter is unreachable.
 *
 * X stores GIFs as silent looping MP4s and offers videos in several sizes.
 * A sticker is only 512px and heavily compressed, so the smallest rendition
 * that is still sharp enough is chosen rather than the largest: it downloads
 * several times faster and keeps long videos under the size cap.
 */

const TWITTER_HOSTS = new Set([
  "x.com",
  "twitter.com",
  "mobile.twitter.com",
  "mobile.x.com",
  "m.twitter.com",
  "fxtwitter.com",
  "vxtwitter.com",
  "fixupx.com",
  "fixvx.com",
  "twittpr.com",
]);

export function isTwitterHost(host: string): boolean {
  return TWITTER_HOSTS.has(host);
}

/** Smallest acceptable short side for a source video, in pixels. */
const MIN_SHORT_SIDE = 360;

interface Variant {
  url: string;
  bitrate: number;
  shortSide: number | null;
}

function shortSideFromUrl(url: string): number | null {
  const match = /\/(\d{2,4})x(\d{2,4})\//.exec(url);
  return match ? Math.min(Number(match[1]), Number(match[2])) : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function asNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

function isMp4Url(url: string): boolean {
  return /\.mp4(?:[?#]|$)/i.test(url);
}

/** Pick the best-fitting MP4 from a list of renditions. */
function pickVariant(rawVariants: unknown, fallbackUrl: string | undefined): string | undefined {
  const variants: Variant[] = [];
  if (Array.isArray(rawVariants)) {
    for (const raw of rawVariants) {
      if (!isRecord(raw)) continue;
      const url = asString(raw.url);
      // FxTwitter lists renditions twice: "variants" (content_type) and "formats" (container).
      const type = asString(raw.content_type) ?? asString(raw.type) ?? "";
      const container = asString(raw.container) ?? "";
      const isMp4 = type === "video/mp4" || container === "mp4" || (!type && !container && isMp4Url(url ?? ""));
      if (!url || !isMp4) continue;
      variants.push({
        url,
        bitrate: asNumber(raw.bitrate) ?? 0,
        shortSide: shortSideFromUrl(url),
      });
    }
  }
  if (variants.length === 0) return fallbackUrl;

  variants.sort((a, b) => a.bitrate - b.bitrate || (a.shortSide ?? 0) - (b.shortSide ?? 0));
  const sharpEnough = variants.find((variant) => (variant.shortSide ?? 0) >= MIN_SHORT_SIDE);
  // Unknown sizes: take a middle bitrate rather than the extremes.
  return (sharpEnough ?? variants[Math.min(variants.length - 1, 1)]).url;
}

interface ParsedPost {
  items: ResolvedItem[];
  photos: ResolvedItem[];
  title?: string;
}

/* ------------------------------------------------------------- FxTwitter */

function parseFxTwitter(data: unknown): ParsedPost | null {
  if (!isRecord(data)) return null;
  const tweet = isRecord(data.tweet) ? data.tweet : isRecord(data.status) ? data.status : null;
  if (!tweet) return null;

  const media = isRecord(tweet.media) ? tweet.media : {};
  const all: unknown[] = Array.isArray(media.all)
    ? media.all
    : [
        ...(Array.isArray(media.videos) ? media.videos : []),
        ...(Array.isArray(media.photos) ? media.photos : []),
      ];

  const items: ResolvedItem[] = [];
  const photos: ResolvedItem[] = [];

  for (const entry of all) {
    if (!isRecord(entry)) continue;
    const type = asString(entry.type) ?? "";
    const url = asString(entry.url);
    const width = asNumber(entry.width);
    const height = asNumber(entry.height);

    if (type === "video" || type === "gif") {
      const picked = pickVariant(entry.variants ?? entry.formats, url);
      if (!picked) continue;
      items.push({
        url: picked,
        kind: "video",
        mime: "video/mp4",
        width,
        height,
        duration: asNumber(entry.duration),
        thumbnail: asString(entry.thumbnail_url),
      });
    } else if (type === "photo" && url) {
      photos.push({ url, kind: "image", width, height, thumbnail: url });
    }
  }

  const author = isRecord(tweet.author) ? asString(tweet.author.screen_name) : undefined;
  return { items, photos, title: author ? `Post by @${author}` : undefined };
}

async function fromFxTwitter(id: string, signal?: AbortSignal): Promise<ParsedPost> {
  const { status, data } = await fetchJson(`https://api.fxtwitter.com/status/${id}`, {
    signal,
    headers: { "user-agent": API_UA },
    headersTimeoutMs: 8_000,
  });

  const code = isRecord(data) && typeof data.code === "number" ? data.code : status;
  if (code === 404) {
    // FxTwitter answers 404 for deleted, private and restricted posts alike.
    throw new ApiError(
      "POST_UNAVAILABLE",
      "That post isn't available. It may have been deleted, or the account is private.",
    );
  }
  if (code === 401 || code === 403) {
    throw new ApiError(
      "POST_UNAVAILABLE",
      "That post is from a private account, or is restricted, so it can't be read.",
    );
  }
  if (code !== 200) throw new Error(`FxTwitter returned ${code}`);

  const parsed = parseFxTwitter(data);
  if (!parsed) throw new Error("FxTwitter returned an unexpected response");
  return parsed;
}

/* ----------------------------------------------------------- syndication */

/** Token scheme used by X's public embed endpoint (as in Vercel's react-tweet). */
function syndicationToken(id: string): string {
  return ((Number(id) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, "");
}

function parseSyndication(data: unknown): ParsedPost | null {
  if (!isRecord(data)) return null;
  if (data.__typename === "TweetTombstone") {
    throw new ApiError(
      "POST_UNAVAILABLE",
      "That post is private, age-restricted or otherwise unavailable.",
    );
  }
  const details = Array.isArray(data.mediaDetails) ? data.mediaDetails : [];
  const items: ResolvedItem[] = [];
  const photos: ResolvedItem[] = [];

  for (const entry of details) {
    if (!isRecord(entry)) continue;
    const type = asString(entry.type) ?? "";
    const poster = asString(entry.media_url_https);
    const info = isRecord(entry.original_info) ? entry.original_info : {};
    const width = asNumber(info.width);
    const height = asNumber(info.height);

    if (type === "video" || type === "animated_gif") {
      const videoInfo = isRecord(entry.video_info) ? entry.video_info : {};
      const picked = pickVariant(videoInfo.variants, undefined);
      if (!picked) continue;
      const millis = asNumber(videoInfo.duration_millis);
      items.push({
        url: picked,
        kind: "video",
        mime: "video/mp4",
        width,
        height,
        duration: millis ? millis / 1000 : undefined,
        thumbnail: poster,
      });
    } else if (type === "photo" && poster) {
      photos.push({ url: poster, kind: "image", width, height, thumbnail: poster });
    }
  }

  const user = isRecord(data.user) ? asString(data.user.screen_name) : undefined;
  return { items, photos, title: user ? `Post by @${user}` : undefined };
}

async function fromSyndication(id: string, signal?: AbortSignal): Promise<ParsedPost> {
  const endpoint = `https://cdn.syndication.twimg.com/tweet-result?id=${id}&lang=en&token=${syndicationToken(id)}`;
  const { status, data } = await fetchJson(endpoint, { signal, headersTimeoutMs: 8_000 });
  if (status === 404) {
    throw new ApiError(
      "POST_UNAVAILABLE",
      "That post isn't available. It may have been deleted, or the account is private.",
    );
  }
  if (status !== 200) throw new Error(`Syndication returned ${status}`);
  const parsed = parseSyndication(data);
  if (!parsed) throw new Error("Syndication returned an unexpected response");
  return parsed;
}

/* ----------------------------------------------------------------- entry */

/** Returns null when the URL is on X but isn't a post link (caller falls back). */
export async function resolveTwitter(url: URL, signal?: AbortSignal): Promise<ResolveSuccess | null> {
  const match = /\/status(?:es)?\/(\d{1,25})/.exec(url.pathname);
  if (!match) {
    throw new ApiError(
      "INVALID_URL",
      "That X link isn't a post. Open the post and copy its link (it contains /status/).",
    );
  }
  const id = match[1];
  // ".../status/123/video/2" points at one specific attachment.
  const indexMatch = /\/(?:video|photo)\/(\d)\b/.exec(url.pathname);
  const preferredIndex = indexMatch ? Number(indexMatch[1]) - 1 : -1;

  let post: ParsedPost;
  try {
    post = await fromFxTwitter(id, signal);
  } catch (primaryError) {
    if (primaryError instanceof ApiError && primaryError.code === "POST_UNAVAILABLE") {
      // FxTwitter is authoritative about deleted and private posts.
      throw primaryError;
    }
    try {
      post = await fromSyndication(id, signal);
    } catch (fallbackError) {
      if (fallbackError instanceof ApiError) throw fallbackError;
      throw new ApiError(
        "UPSTREAM_ERROR",
        "Couldn't read that post right now. X may be rate-limiting; try again in a moment.",
      );
    }
  }

  if (post.items.length > 0) {
    const items = [...post.items];
    if (preferredIndex > 0 && preferredIndex < items.length) {
      items.unshift(...items.splice(preferredIndex, 1));
    }
    return { ok: true, source: "x", title: post.title, items };
  }

  if (post.photos.length > 0) {
    return {
      ok: true,
      source: "x",
      title: post.title,
      items: post.photos,
      notice: "That post has no GIF or video, so its photo will become a still sticker.",
    };
  }

  throw new ApiError("NO_MEDIA", "That post has no GIF, video or photo to turn into a sticker.");
}
