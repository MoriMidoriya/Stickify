/**
 * Identify a media file from its first bytes. Servers lie about content types
 * and URLs often have no extension, so the bytes are the source of truth.
 */

export type MediaFormat = "gif" | "png" | "jpeg" | "webp" | "avif" | "mp4" | "webm";

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  let out = "";
  for (let i = 0; i < length && offset + i < bytes.length; i++) {
    out += String.fromCharCode(bytes[offset + i]);
  }
  return out;
}

export function sniffFormat(bytes: Uint8Array): MediaFormat | null {
  if (bytes.length < 12) return null;

  if (ascii(bytes, 0, 4) === "GIF8") return "gif";
  if (bytes[0] === 0x89 && ascii(bytes, 1, 3) === "PNG") return "png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpeg";
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WEBP") return "webp";
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return "webm";

  // ISO base media files start with a box; the usual first one is "ftyp".
  const box = ascii(bytes, 4, 4);
  if (box === "ftyp") {
    const brand = ascii(bytes, 8, 4);
    if (brand === "avif" || brand === "avis") return "avif";
    return "mp4";
  }
  if (box === "moov" || box === "mdat" || box === "free" || box === "wide" || box === "skip") {
    return "mp4";
  }
  return null;
}

/** Fall back to the declared MIME type or the file extension. */
export function formatFromHints(mime: string, name: string): MediaFormat | null {
  const type = mime.split(";")[0].trim().toLowerCase();
  const extension = (name.split(/[?#]/)[0].split(".").pop() ?? "").toLowerCase();

  if (type === "image/gif" || extension === "gif") return "gif";
  if (type === "image/png" || type === "image/apng" || extension === "png" || extension === "apng") {
    return "png";
  }
  if (type === "image/jpeg" || extension === "jpg" || extension === "jpeg") return "jpeg";
  if (type === "image/webp" || extension === "webp") return "webp";
  if (type === "image/avif" || extension === "avif") return "avif";
  if (type === "video/webm" || extension === "webm" || extension === "mkv") return "webm";
  if (
    type === "video/mp4" ||
    type === "video/quicktime" ||
    type === "video/x-m4v" ||
    extension === "mp4" ||
    extension === "m4v" ||
    extension === "mov"
  ) {
    return "mp4";
  }
  return null;
}

export function isVideoFormat(format: MediaFormat): boolean {
  return format === "mp4" || format === "webm";
}
