import type { ResolvedItem } from "@/lib/shared/types";
import { UserError } from "./api";

/**
 * GIF search, powered by GIPHY.
 *
 * GIPHY asks for searches to be made from the visitor's browser rather than
 * relayed through a server, so that is what happens here: the browser talks
 * to api.giphy.com directly and this site's server is never involved. That
 * is also why the key is a NEXT_PUBLIC_ variable: GIPHY keys are meant to be
 * shipped inside apps and pages, and anyone can read this one.
 *
 * Tenor is not searched: Google closed the Tenor API on June 30, 2026.
 * Pasted Tenor links still work, through the link resolver.
 */

export const GIF_PROVIDER = "GIPHY";
export const GIF_PROVIDER_HOME = "https://giphy.com/";

const API_KEY = (process.env.NEXT_PUBLIC_GIPHY_API_KEY ?? "").trim();
/** Whether a GIPHY key was set when the site was built. Without one, search is hidden. */
export const gifSearchEnabled = API_KEY !== "";

/** GIFs are ordinary clips; stickers have a transparent background. */
export type GifKind = "gifs" | "stickers";

/** GIPHY's limit for a search phrase. */
export const GIF_QUERY_MAX_LENGTH = 50;
const PAGE_SIZE = 24;
/** Nothing rated above this is shown. */
const RATING = "pg-13";
const TIMEOUT_MS = 15_000;

export interface GifResult {
  id: string;
  title: string;
  /** Its page on giphy.com. */
  pageUrl: string;
  /** The small moving preview shown in the results. */
  preview: { url: string; width: number; height: number };
  /** The full-size file that is opened in the editor. */
  media: ResolvedItem;
}

export interface GifPage {
  items: GifResult[];
  /** Where the next page starts, or null when there is nothing more. */
  nextOffset: number | null;
}

/** Only links that really point at GIPHY over HTTPS are ever used. */
function giphyUrl(value: unknown): string | null {
  if (typeof value !== "string" || value === "") return null;
  try {
    const url = new URL(value);
    const onGiphy = url.hostname === "giphy.com" || url.hostname.endsWith(".giphy.com");
    return url.protocol === "https:" && onGiphy ? url.href : null;
  } catch {
    return null;
  }
}

/** GIPHY sends numbers as strings ("480"). */
function count(value: unknown): number | undefined {
  const number = typeof value === "string" ? Number(value) : typeof value === "number" ? value : NaN;
  return Number.isFinite(number) && number > 0 ? number : undefined;
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

function parseItem(raw: unknown, kind: GifKind): GifResult | null {
  const item = record(raw);
  const images = record(item.images);
  const id = typeof item.id === "string" ? item.id : "";
  if (!id) return null;

  // The 200-pixel-wide rendition, as WebP where there is one: a fraction of the GIF's size.
  const small = record(images.fixed_width);
  const previewUrl = giphyUrl(small.webp) ?? giphyUrl(small.url);
  if (!previewUrl) return null;

  const original = record(images.original);
  const gif = giphyUrl(original.url);
  // Stickers must stay GIFs: MP4 has no transparency.
  const mp4 = kind === "gifs" ? giphyUrl(original.mp4) : null;
  const url = mp4 ?? gif;
  if (!url) return null;

  const title = typeof item.title === "string" ? item.title.trim() : "";
  return {
    id,
    title: title || (kind === "stickers" ? "GIPHY sticker" : "GIPHY GIF"),
    pageUrl: giphyUrl(item.url) ?? `https://giphy.com/${kind}/${encodeURIComponent(id)}`,
    preview: { url: previewUrl, width: count(small.width) ?? 200, height: count(small.height) ?? 200 },
    media: {
      url,
      kind: mp4 ? "video" : "gif",
      mime: mp4 ? "video/mp4" : "image/gif",
      width: count(original.width),
      height: count(original.height),
      size: count(mp4 ? original.mp4_size : original.size),
    },
  };
}

/** Read a GIPHY search response. Anything unexpected in it is skipped, never trusted. */
export function parseGifPage(payload: unknown, kind: GifKind): GifPage {
  const body = record(payload);
  const data = Array.isArray(body.data) ? body.data : [];
  const items = data.flatMap((raw) => parseItem(raw, kind) ?? []);

  const pagination = record(body.pagination);
  const offset = count(pagination.offset) ?? 0;
  const received = count(pagination.count) ?? data.length;
  const total = count(pagination.total_count) ?? 0;
  const next = offset + received;
  return { items, nextOffset: received > 0 && next < total ? next : null };
}

/** What to tell the user when GIPHY answers with an error status. */
export function gifSearchError(status: number): UserError {
  if (status === 401 || status === 403) {
    return new UserError(
      "GIF search isn't set up correctly on this site: GIPHY didn't accept its key.",
      "NOT_CONFIGURED",
    );
  }
  if (status === 429) {
    return new UserError(
      "GIPHY's search limit for this site has been reached for now. Try again in a while, or paste a link to a GIF instead.",
      "RATE_LIMITED",
    );
  }
  if (status === 400 || status === 414) {
    return new UserError("GIPHY couldn't use that search. Try fewer or simpler words.", "BAD_REQUEST");
  }
  return new UserError("GIPHY isn't answering right now. Please try again in a moment.", "UPSTREAM_ERROR");
}

/** Pages already fetched in this visit, so going back to a search costs no request. */
const cache = new Map<string, GifPage>();
const CACHE_LIMIT = 40;

function language(): string | null {
  const tag = typeof navigator === "undefined" ? "" : navigator.language;
  const code = tag.slice(0, 2).toLowerCase();
  return /^[a-z]{2}$/.test(code) ? code : null;
}

/** Search GIPHY for GIFs or stickers. Throws UserError with a message for the user. */
export async function searchGifs(
  query: string,
  kind: GifKind,
  offset: number,
  signal?: AbortSignal,
): Promise<GifPage> {
  if (!gifSearchEnabled) {
    throw new UserError("GIF search isn't switched on for this site.", "NOT_CONFIGURED");
  }
  // GIPHY asks for the words exactly as they were typed.
  const text = query.trim().slice(0, GIF_QUERY_MAX_LENGTH);
  const key = `${kind}\n${text.toLowerCase()}\n${offset}`;
  const known = cache.get(key);
  if (known) return known;

  const url = new URL(`https://api.giphy.com/v1/${kind}/search`);
  url.searchParams.set("api_key", API_KEY);
  url.searchParams.set("q", text);
  url.searchParams.set("limit", String(PAGE_SIZE));
  url.searchParams.set("offset", String(offset));
  url.searchParams.set("rating", RATING);
  const lang = language();
  if (lang) url.searchParams.set("lang", lang);

  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(url, {
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      credentials: "omit",
      referrerPolicy: "no-referrer",
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new UserError(
      timeout.aborted
        ? "GIPHY took too long to answer. Please try again."
        : "Couldn't reach GIPHY. Check your connection; an ad or tracker blocker can also get in the way.",
      timeout.aborted ? "TIMEOUT" : "UPSTREAM_ERROR",
    );
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw gifSearchError(response.status);
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new UserError("GIPHY sent an answer that couldn't be read. Please try again.", "UPSTREAM_ERROR");
  }
  const page = parseGifPage(payload, kind);
  if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value as string);
  cache.set(key, page);
  return page;
}
