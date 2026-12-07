/**
 * Identify a media file from its first bytes. Servers lie about content types
 * and URLs often have no extension, so the bytes are the source of truth.
 */

export type MediaFormat =
  | "gif"
  | "png"
  | "jpeg"
  | "webp"
  | "avif"
  | "mp4"
  | "webm"
  /** Telegram animated sticker: gzip-compressed Lottie JSON. */
  | "tgs"
  /** Plain Lottie JSON. */
  | "lottie";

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
  // gzip: the only gzipped media this app handles is a Telegram .tgs sticker.
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) return "tgs";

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

  if (extension === "tgs" || type === "application/x-tgsticker") return "tgs";
  if (extension === "json" || type === "application/json") return "lottie";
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

const AUDIO_EXTENSIONS = new Set([
  "mp3",
  "m4a",
  "m4b",
  "aac",
  "wav",
  "wave",
  "ogg",
  "oga",
  "opus",
  "flac",
  "weba",
]);

/**
 * Whether a file is sound rather than a picture, so it can be added to the
 * sticker's sound instead of being opened as the sticker itself.
 *
 * The declared type and the extension are checked first, because audio-only
 * WebM and MP4 files start with the same bytes as their video versions.
 */
export function isAudioFile(bytes: Uint8Array, mime: string, name: string): boolean {
  const type = mime.split(";")[0].trim().toLowerCase();
  if (type.startsWith("audio/")) return true;
  if (type.startsWith("video/") || type.startsWith("image/")) return false;

  const extension = (name.split(/[?#]/)[0].split(".").pop() ?? "").toLowerCase();
  if (AUDIO_EXTENSIONS.has(extension)) return true;
  if (bytes.length < 12) return false;

  if (ascii(bytes, 0, 3) === "ID3") return true; // MP3 with a tag
  if (ascii(bytes, 0, 4) === "OggS" || ascii(bytes, 0, 4) === "fLaC") return true;
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WAVE") return true;
  if (ascii(bytes, 4, 4) === "ftyp") {
    const brand = ascii(bytes, 8, 4);
    return brand === "M4A " || brand === "M4B ";
  }
  // A bare MPEG audio or ADTS (AAC) frame: eleven set bits, then a valid layer.
  // JPEG also starts with 0xFF, but its second byte (0xD8) doesn't have those bits set.
  if (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0) {
    const version = (bytes[1] >> 3) & 0x03;
    const layer = (bytes[1] >> 1) & 0x03;
    const adts = (bytes[1] & 0xf6) === 0xf0;
    return adts || (version !== 1 && layer !== 0);
  }
  return false;
}
