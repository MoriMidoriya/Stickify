/**
 * WhatsApp sticker metadata.
 *
 * WhatsApp reads a sticker's pack name, its emoji and (for a sound sticker)
 * the hash of its sound from a small JSON document inside the WebP file's EXIF
 * chunk. The layout below is the one WhatsApp's own apps write: a minimal TIFF
 * header with a single entry, tag 0x5741 ("WA"), followed by the JSON.
 */

export interface StickerMetadata {
  packId: string;
  packName: string;
  publisher: string;
  emojis: string[];
  /**
   * Base64 SHA-256 of the sticker's sound file. WhatsApp only plays a sound
   * whose hash matches the one written here, so this is what ties the two.
   */
  soundSha256?: string;
}

/** TIFF header, one IFD entry (tag "WA", type 7, <length>, data at offset 22). */
const EXIF_HEADER = [
  0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00, 0x01, 0x00, 0x41, 0x57, 0x07, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x16, 0x00, 0x00, 0x00,
];
const EXIF_LENGTH_OFFSET = 14;

const VP8X_FLAG_EXIF = 0x08;

export function stickerExif(meta: StickerMetadata): Uint8Array {
  const json = new TextEncoder().encode(
    JSON.stringify({
      "sticker-pack-id": meta.packId,
      "sticker-pack-name": meta.packName,
      "sticker-pack-publisher": meta.publisher,
      emojis: meta.emojis,
      ...(meta.soundSha256 ? { "sound-sha256": meta.soundSha256 } : {}),
    }),
  );
  const out = new Uint8Array(EXIF_HEADER.length + json.length);
  out.set(EXIF_HEADER);
  new DataView(out.buffer).setUint32(EXIF_LENGTH_OFFSET, json.length, true);
  out.set(json, EXIF_HEADER.length);
  return out;
}

interface Chunk {
  id: string;
  /** Header, payload and pad byte. */
  bytes: Uint8Array;
}

function fourCC(data: Uint8Array, offset: number): string {
  return String.fromCharCode(data[offset], data[offset + 1], data[offset + 2], data[offset + 3]);
}

function readChunks(webp: Uint8Array): Chunk[] {
  if (webp.length < 20 || fourCC(webp, 0) !== "RIFF" || fourCC(webp, 8) !== "WEBP") {
    throw new Error("Not a WebP file");
  }
  const view = new DataView(webp.buffer, webp.byteOffset, webp.byteLength);
  const chunks: Chunk[] = [];
  let offset = 12;
  while (offset + 8 <= webp.length) {
    const size = view.getUint32(offset + 4, true);
    const padded = 8 + size + (size & 1);
    let bytes = webp.subarray(offset, Math.min(offset + padded, webp.length));
    // A final odd-sized chunk may be missing its pad byte; restore it.
    if (bytes.length < padded) {
      const fixed = new Uint8Array(padded);
      fixed.set(bytes);
      bytes = fixed;
    }
    chunks.push({ id: fourCC(webp, offset), bytes });
    offset += padded;
  }
  return chunks;
}

/**
 * Return a copy of an extended-format WebP (one with a VP8X header, which
 * every animated WebP has) carrying the given EXIF data, replacing any it had.
 */
export function setWebpExif(webp: Uint8Array, exif: Uint8Array): Uint8Array {
  const chunks = readChunks(webp);
  if (chunks[0]?.id !== "VP8X") throw new Error("Only extended-format WebP files can carry metadata");

  const exifChunk = new Uint8Array(8 + exif.length + (exif.length & 1));
  exifChunk.set([0x45, 0x58, 0x49, 0x46]); // "EXIF"
  new DataView(exifChunk.buffer).setUint32(4, exif.length, true);
  exifChunk.set(exif, 8);

  // The container wants EXIF after the image data and before any XMP.
  const kept = chunks.filter((chunk) => chunk.id !== "EXIF" && chunk.id !== "XMP ");
  const xmp = chunks.filter((chunk) => chunk.id === "XMP ");
  const parts = [...kept.map((chunk) => chunk.bytes), exifChunk, ...xmp.map((chunk) => chunk.bytes)];

  const total = 12 + parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  out.set(webp.subarray(0, 12));
  new DataView(out.buffer).setUint32(4, total - 8, true);
  let offset = 12;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  // The VP8X chunk is first: its flags byte sits right after its 8-byte header.
  out[12 + 8] |= VP8X_FLAG_EXIF;
  return out;
}

/** The metadata JSON stored in a sticker, or null when it has none. */
export function readStickerMetadata(webp: Uint8Array): Record<string, unknown> | null {
  const chunk = readChunks(webp).find((entry) => entry.id === "EXIF");
  if (!chunk) return null;
  const view = new DataView(chunk.bytes.buffer, chunk.bytes.byteOffset, chunk.bytes.byteLength);
  const exif = chunk.bytes.subarray(8, 8 + view.getUint32(4, true));
  if (exif.length < EXIF_HEADER.length) return null;
  const length = new DataView(exif.buffer, exif.byteOffset, exif.byteLength).getUint32(EXIF_LENGTH_OFFSET, true);
  try {
    const json = new TextDecoder().decode(exif.subarray(EXIF_HEADER.length, EXIF_HEADER.length + length));
    return JSON.parse(json) as Record<string, unknown>;
  } catch {
    return null;
  }
}
