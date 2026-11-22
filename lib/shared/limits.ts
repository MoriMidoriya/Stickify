/**
 * Limits shared by the server routes and the browser.
 */

/** Largest remote file the proxy will stream, and the browser will download. */
export const MAX_REMOTE_BYTES = 25 * 1024 * 1024;

/** Longest URL we accept anywhere. */
export const MAX_URL_LENGTH = 2048;

/**
 * Content types the proxy is willing to relay. Deliberately excludes SVG and
 * HTML so nothing scriptable can ever be served from this origin.
 */
export const PROXY_MEDIA_TYPES = new Set([
  "image/gif",
  "image/webp",
  "image/png",
  "image/apng",
  "image/jpeg",
  "image/avif",
  "video/mp4",
  "video/webm",
  "video/quicktime",
  "video/x-m4v",
]);

/** Types that say nothing about the content; the browser sniffs these. */
export const OPAQUE_TYPES = new Set([
  "application/octet-stream",
  "binary/octet-stream",
]);

const EXTENSION_TYPES: Record<string, string> = {
  gif: "image/gif",
  webp: "image/webp",
  png: "image/png",
  apng: "image/apng",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  avif: "image/avif",
  mp4: "video/mp4",
  m4v: "video/x-m4v",
  webm: "video/webm",
  mov: "video/quicktime",
};

/** Guess a media MIME type from a URL path or file name, if it has a media extension. */
export function mimeFromExtension(pathOrName: string): string | undefined {
  const clean = pathOrName.split(/[?#]/)[0] ?? "";
  const dot = clean.lastIndexOf(".");
  if (dot < 0) return undefined;
  return EXTENSION_TYPES[clean.slice(dot + 1).toLowerCase()];
}

/** Strip parameters ("; charset=...") and lowercase a Content-Type header value. */
export function baseMime(contentType: string | null | undefined): string {
  return (contentType ?? "").split(";")[0].trim().toLowerCase();
}
