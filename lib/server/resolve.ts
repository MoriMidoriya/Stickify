import type { ResolveSuccess, ResolvedItem } from "@/lib/shared/types";
import { MAX_URL_LENGTH, baseMime } from "@/lib/shared/limits";
import { ApiError } from "./errors";
import { parseMetaRefresh, parseOpenGraph, type OpenGraphMedia } from "./html";
import {
  absoluteMediaUrl,
  assertSizeAllowed,
  declaredSize,
  kindFromMime,
  mediaMimeOf,
} from "./resolvers/common";
import { isGiphyHost, resolveGiphy } from "./resolvers/giphy";
import { isTenorHost, resolveTenor } from "./resolvers/tenor";
import { isTwitterHost, resolveTwitter } from "./resolvers/twitter";
import { API_UA, getHeader, readText, safeRequest } from "./safeFetch";
import { assertPublicHttpUrl } from "./ssrf";

/**
 * Turns whatever the user pasted into one or more direct media URLs.
 *
 * Site-specific resolvers run first (X, GIPHY, Tenor). Anything else is
 * requested once: a media response is used as-is, an HTML page is searched for
 * Open Graph video/image tags, and a redirect onto a known site is handed back
 * to that site's resolver.
 */

const MAX_HOPS = 2;
const HTML_BYTES = 768 * 1024;

/** Short-link hosts that only issue a real HTTP redirect to non-browser clients. */
const REDIRECTOR_HOSTS = new Set(["t.co"]);

/** Pull a URL out of pasted text and make sure it has a scheme. */
export function normalizeInput(raw: unknown): string {
  if (typeof raw !== "string") {
    throw new ApiError("BAD_REQUEST", "Send a JSON body like { \"url\": \"https://...\" }.");
  }
  const text = raw.trim();
  if (!text) throw new ApiError("INVALID_URL", "Paste a link first.");
  if (text.length > MAX_URL_LENGTH) {
    throw new ApiError("INVALID_URL", "That link is too long.");
  }

  const embedded = /https?:\/\/[^\s<>"']+/i.exec(text);
  if (embedded) return embedded[0].replace(/[),.;!?]+$/, "");
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(text)) return `https://${text}`;
  throw new ApiError("INVALID_URL", "That doesn't look like a valid link.");
}

function knownSiteHost(url: URL): string {
  return url.hostname.toLowerCase().replace(/^www\./, "");
}

function isMp4(entry: OpenGraphMedia): boolean {
  return (entry.type ?? "").startsWith("video/mp4") || /\.(mp4|m4v)(?:[?#]|$)/i.test(entry.url);
}

function isWebm(entry: OpenGraphMedia): boolean {
  return (entry.type ?? "").startsWith("video/webm") || /\.webm(?:[?#]|$)/i.test(entry.url);
}

function isGif(entry: OpenGraphMedia): boolean {
  return entry.type === "image/gif" || /\.gif(?:[?#]|$)/i.test(entry.url);
}

async function resolveGeneric(url: URL, signal: AbortSignal | undefined, hop: number): Promise<ResolveSuccess> {
  const response = await safeRequest(url, {
    signal,
    headers: {
      accept: "text/html,application/xhtml+xml;q=0.9,image/*;q=0.8,video/*;q=0.8,*/*;q=0.5",
      "accept-encoding": "gzip, deflate, br",
      ...(REDIRECTOR_HOSTS.has(url.hostname.toLowerCase()) ? { "user-agent": API_UA } : {}),
    },
  });

  // A short link or redirect may have landed on a site we know how to handle.
  if (hop < MAX_HOPS && knownSiteHost(response.url) !== knownSiteHost(url)) {
    const host = knownSiteHost(response.url);
    if (isTwitterHost(host) || isGiphyHost(host) || isTenorHost(host)) {
      response.dispose();
      return dispatch(response.url, signal, hop + 1);
    }
  }

  if (response.status === 404 || response.status === 410) {
    response.dispose();
    throw new ApiError("NOT_FOUND", "Nothing was found at that link.");
  }
  if (response.status === 401 || response.status === 403) {
    response.dispose();
    throw new ApiError("UPSTREAM_ERROR", "That site refused the request, so the link can't be read.");
  }
  if (response.status < 200 || response.status >= 300) {
    response.dispose();
    throw new ApiError("UPSTREAM_ERROR", `That site returned an error (HTTP ${response.status}).`);
  }

  // Direct media file.
  const mediaMime = mediaMimeOf(response);
  if (mediaMime) {
    const kind = kindFromMime(mediaMime);
    const size = declaredSize(response);
    response.dispose();
    if (!kind) throw new ApiError("UNSUPPORTED_MEDIA", "That file type isn't supported.");
    assertSizeAllowed(size);
    return {
      ok: true,
      source: "direct",
      items: [{ url: response.url.toString(), kind, mime: mediaMime, size }],
    };
  }

  const contentType = baseMime(getHeader(response, "content-type"));
  if (contentType !== "text/html" && contentType !== "application/xhtml+xml") {
    response.dispose();
    throw new ApiError(
      "UNSUPPORTED_MEDIA",
      "That link isn't a GIF, video or image, or a page containing one.",
    );
  }

  const html = await readText(response, HTML_BYTES);

  const refresh = parseMetaRefresh(html);
  if (refresh && hop < MAX_HOPS) {
    const next = absoluteMediaUrl(refresh, response.url);
    if (next && next !== response.url.toString()) return dispatch(new URL(next), signal, hop + 1);
  }

  const og = parseOpenGraph(html);
  const video = og.videos.find(isMp4) ?? og.videos.find(isWebm);
  const gif = og.images.find(isGif);
  const image = og.images[0];

  const build = (entry: OpenGraphMedia, kind: ResolvedItem["kind"]): ResolvedItem | null => {
    const mediaUrl = absoluteMediaUrl(entry.url, response.url);
    return mediaUrl ? { url: mediaUrl, kind, width: entry.width, height: entry.height } : null;
  };

  const animated = (video && build(video, "video")) || (gif && build(gif, "gif"));
  if (animated) return { ok: true, source: "page", title: og.title, items: [animated] };

  const still = image && build(image, "image");
  if (still) {
    return {
      ok: true,
      source: "page",
      title: og.title,
      items: [still],
      notice: "No GIF or video was found on that page, so its preview image will become a still sticker.",
    };
  }

  throw new ApiError("NO_MEDIA", "Couldn't find a GIF, video or image at that link.");
}

async function dispatch(url: URL, signal: AbortSignal | undefined, hop: number): Promise<ResolveSuccess> {
  const host = knownSiteHost(url);

  if (isTwitterHost(host)) {
    const resolved = await resolveTwitter(url, signal);
    if (resolved) return resolved;
  } else if (isGiphyHost(host)) {
    const resolved = await resolveGiphy(url, signal);
    if (resolved) return resolved;
  } else if (isTenorHost(host)) {
    const resolved = await resolveTenor(url, signal);
    if (resolved) return resolved;
  }
  return resolveGeneric(url, signal, hop);
}

export async function resolveMedia(rawInput: unknown, signal?: AbortSignal): Promise<ResolveSuccess> {
  const url = assertPublicHttpUrl(normalizeInput(rawInput));
  return dispatch(url, signal, 0);
}
