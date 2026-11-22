import type { ResolveSuccess } from "@/lib/shared/types";
import { ApiError } from "../errors";
import { probeMedia } from "./common";

/**
 * GIPHY.
 *
 * Every GIPHY item has a stable id, and i.giphy.com serves the raw files for
 * it with permissive CORS:
 *   https://i.giphy.com/media/<id>/giphy.mp4   small, used for ordinary GIFs
 *   https://i.giphy.com/media/<id>/giphy.gif   keeps transparency, used for stickers
 */

const GIPHY_ID = /^[A-Za-z0-9]{5,40}$/;
const MEDIA_FILE = /\.(gif|mp4|webp)$/i;

export function isGiphyHost(host: string): boolean {
  return host === "giphy.com" || host.endsWith(".giphy.com");
}

interface GiphyRef {
  id: string;
  /** True when transparency must be preserved (sticker pages, explicit .gif links). */
  wantsGif: boolean;
}

function parseGiphyUrl(url: URL): GiphyRef | null {
  const segments = url.pathname.split("/").filter(Boolean);
  if (segments.length === 0) return null;
  const last = segments[segments.length - 1];

  // Raw media: /media/<id>/giphy.gif, /media/v1.<token>/<id>/200.gif, /<id>.gif
  if (MEDIA_FILE.test(last)) {
    const isMp4 = /\.mp4$/i.test(last);
    // The id is the folder holding the file, or the file name itself on i.giphy.com.
    const id = segments.length >= 2 ? segments[segments.length - 2] : last.replace(MEDIA_FILE, "");
    return GIPHY_ID.test(id) ? { id, wantsGif: !isMp4 } : null;
  }

  const section = segments[0];
  if (section === "clips") return null; // clips are hosted differently; use page metadata
  if (section === "gifs" || section === "stickers" || section === "embed" || section === "media") {
    // Page slugs end with the id: /gifs/funny-cat-typing-JIX9t2j0ZTN9S
    const id = last.includes("-") ? last.slice(last.lastIndexOf("-") + 1) : last;
    return GIPHY_ID.test(id) ? { id, wantsGif: section === "stickers" } : null;
  }
  return null;
}

/** Returns null when the URL isn't a recognisable GIPHY item (caller falls back). */
export async function resolveGiphy(url: URL, signal?: AbortSignal): Promise<ResolveSuccess | null> {
  const ref = parseGiphyUrl(url);
  if (!ref) return null;

  const base = `https://i.giphy.com/media/${ref.id}`;
  const order = ref.wantsGif ? [`${base}/giphy.gif`, `${base}/giphy.mp4`] : [`${base}/giphy.mp4`, `${base}/giphy.gif`];

  for (const candidate of order) {
    const item = await probeMedia(candidate, signal);
    if (item) return { ok: true, source: "giphy", items: [item] };
  }
  throw new ApiError("NOT_FOUND", "That GIPHY link doesn't point to an available GIF.");
}
