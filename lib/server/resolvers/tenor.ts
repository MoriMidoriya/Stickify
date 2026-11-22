import type { ResolveSuccess, ResolvedItem } from "@/lib/shared/types";
import { ApiError } from "../errors";
import { parseOpenGraph } from "../html";
import { fetchHtml } from "../safeFetch";
import { absoluteMediaUrl, probeMedia } from "./common";

/**
 * Tenor.
 *
 * Tenor's API was shut down in June 2026, but tenor.com/view/... pages still
 * list their files in Open Graph tags: an MP4 in og:video and the GIF in
 * og:image. The MP4 is a fraction of the GIF's size, so it is preferred.
 *
 * Transparent stickers are the exception. Their Open Graph files are opaque,
 * but every Tenor file URL has the shape
 *   https://media.tenor.com/<11-char media id><5-char format code>/<slug>.<ext>
 * and the format code "AAAAi" is the transparent GIF. It only exists for
 * stickers, so probing it both detects a sticker and yields the right file.
 */

const TRANSPARENT_GIF_CODE = "AAAAi";
const MEDIA_URL = /^https:\/\/(?:media\d*|c)\.tenor\.com\/(?:m\/)?([\w-]{11})([\w-]{5})\/([^/?#]+)\.\w+$/;

export function isTenorHost(host: string): boolean {
  return host === "tenor.com" || host.endsWith(".tenor.com") || host === "tenor.co";
}

function isTenorMediaHost(host: string): boolean {
  return /^(media\d*|c)\.tenor\.com$/.test(host);
}

/**
 * media1.tenor.com/m/... answers browsers with an HTML wrapper page;
 * media.tenor.com always serves the raw file.
 */
function rawFileUrl(url: string): string {
  return url.replace(/^https:\/\/media\d+\.tenor\.com\/m\//, "https://media.tenor.com/");
}

/** Returns null for raw media URLs, which the generic resolver handles. */
export async function resolveTenor(url: URL, signal?: AbortSignal): Promise<ResolveSuccess | null> {
  if (isTenorMediaHost(url.hostname.toLowerCase())) return null;

  const page = await fetchHtml(url.toString(), { signal });
  if (page.status === 404 || page.status === 410) {
    throw new ApiError("NOT_FOUND", "That Tenor GIF doesn't exist anymore.");
  }
  if (page.status >= 400) {
    throw new ApiError("UPSTREAM_ERROR", `Tenor returned an error (HTTP ${page.status}).`);
  }

  const og = parseOpenGraph(page.html);
  const video = og.videos.find(
    (entry) => entry.type === "video/mp4" || /\.mp4(?:[?#]|$)/i.test(entry.url),
  );
  const gif = og.images.find(
    (entry) => entry.type === "image/gif" || /\.gif(?:[?#]|$)/i.test(entry.url),
  );

  const videoUrl = video ? absoluteMediaUrl(video.url, page.url) : null;
  const gifUrl = gif ? absoluteMediaUrl(rawFileUrl(gif.url), page.url) : null;

  // Sticker? Then the transparent GIF exists and is the file to use.
  const parts = MEDIA_URL.exec(videoUrl ?? gifUrl ?? "");
  if (parts) {
    const transparent = await probeMedia(
      `https://media.tenor.com/${parts[1]}${TRANSPARENT_GIF_CODE}/${parts[3]}.gif`,
      signal,
    );
    if (transparent && transparent.mime === "image/gif") {
      return { ok: true, source: "tenor", title: og.title, items: [transparent] };
    }
  }

  let item: ResolvedItem | null = null;
  if (videoUrl) {
    item = { url: videoUrl, kind: "video", mime: "video/mp4", width: video?.width, height: video?.height };
  } else if (gifUrl) {
    item = { url: gifUrl, kind: "gif", mime: "image/gif", width: gif?.width, height: gif?.height };
  }
  if (item) return { ok: true, source: "tenor", title: og.title, items: [item] };

  throw new ApiError("NO_MEDIA", "Couldn't find a GIF on that Tenor page.");
}
