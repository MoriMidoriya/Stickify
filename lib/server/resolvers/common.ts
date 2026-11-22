import {
  MAX_REMOTE_BYTES,
  OPAQUE_TYPES,
  PROXY_MEDIA_TYPES,
  baseMime,
  mimeFromExtension,
} from "@/lib/shared/limits";
import type { MediaKind, ResolvedItem } from "@/lib/shared/types";
import { ApiError } from "../errors";
import { getHeader, safeRequest, type SafeResponse } from "../safeFetch";
import { assertPublicHttpUrl } from "../ssrf";

export function kindFromMime(mime: string): MediaKind | null {
  if (mime === "image/gif") return "gif";
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("image/")) return "image";
  return null;
}

/** Guess what a URL holds from its extension alone (no request made). */
export function kindFromUrl(url: string): MediaKind | null {
  const mime = mimeFromExtension(safePathname(url));
  return mime ? kindFromMime(mime) : null;
}

function safePathname(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
}

/**
 * The media MIME type of a response, or undefined when it isn't media.
 * Untyped responses ("application/octet-stream") fall back to the extension.
 */
export function mediaMimeOf(response: SafeResponse): string | undefined {
  const declared = baseMime(getHeader(response, "content-type"));
  if (PROXY_MEDIA_TYPES.has(declared)) return declared;
  if (!declared || OPAQUE_TYPES.has(declared)) return mimeFromExtension(response.url.pathname);
  return undefined;
}

export function declaredSize(response: SafeResponse): number | undefined {
  const length = Number(getHeader(response, "content-length"));
  return Number.isFinite(length) && length > 0 ? length : undefined;
}

export function assertSizeAllowed(size: number | undefined): void {
  if (size !== undefined && size > MAX_REMOTE_BYTES) {
    throw new ApiError(
      "TOO_LARGE",
      "That file is larger than 25 MB. Try a shorter clip or a lower-resolution version.",
    );
  }
}

/**
 * Fetch only the headers of a media URL to confirm it exists and learn its
 * type and size. Returns null when the URL doesn't hold a usable media file.
 */
export async function probeMedia(url: string, signal?: AbortSignal): Promise<ResolvedItem | null> {
  let response: SafeResponse;
  try {
    response = await safeRequest(url, { signal });
  } catch (error) {
    if (error instanceof ApiError && (error.code === "BLOCKED_URL" || error.code === "TIMEOUT")) {
      throw error;
    }
    return null;
  }
  try {
    if (response.status !== 200 && response.status !== 206) return null;
    const mime = mediaMimeOf(response);
    const kind = mime ? kindFromMime(mime) : null;
    if (!mime || !kind) return null;
    const size = declaredSize(response);
    assertSizeAllowed(size);
    return { url: response.url.toString(), kind, mime, size };
  } finally {
    response.dispose();
  }
}

/** Resolve a possibly relative URL found in a page, keeping only safe public ones. */
export function absoluteMediaUrl(candidate: string, base: URL): string | null {
  try {
    return assertPublicHttpUrl(new URL(candidate, base).toString()).toString();
  } catch {
    return null;
  }
}
