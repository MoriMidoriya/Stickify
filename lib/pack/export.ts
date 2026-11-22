import { strToU8, zipSync, type Zippable } from "fflate";
import { PACK_MAX, PACK_MIN, type PackMeta, type PackSticker } from "./store";

/**
 * Pack exports.
 *
 *  - .wastickers  the container the "Sticker Maker" apps open as a ready-made
 *                 pack (the route that keeps each sticker byte-for-byte).
 *  - .zip         every sticker as NN.webp plus tray_icon.png and a README,
 *                 for any other sticker app that imports WebP files.
 */

/** WebP and PNG are already compressed; store them as-is. */
const STORE = { level: 0 } as const;
const FAST = { level: 1 } as const;

function pad(index: number): string {
  return String(index + 1).padStart(2, "0");
}

function toBlob(files: Zippable, type: string): Blob {
  const zipped = zipSync(files);
  return new Blob([zipped as Uint8Array<ArrayBuffer>], { type });
}

const README = `Stickify sticker pack
=====================

Files
  NN.webp        WhatsApp-ready stickers: 512x512 WebP within WhatsApp's size limits
  tray_icon.png  96x96 icon that sticker apps show for the pack

Getting them into WhatsApp
  WhatsApp only accepts ready-made sticker files through a sticker app on your
  phone. Install one (for example "Sticker Maker" on Android or "Sticker Maker
  Studio" on iPhone), create a pack, import these .webp files, then tap
  "Add to WhatsApp".

  A WhatsApp pack needs at least 3 stickers, at most 30, and cannot mix
  animated and still stickers.

  Sending a .webp file in a chat does NOT make it a sticker: WhatsApp turns
  it into an ordinary still photo.
`;

export function buildPackZip(stickers: PackSticker[], meta: PackMeta): Blob {
  const files: Zippable = {};
  stickers.forEach((sticker, index) => {
    files[`${pad(index)}.webp`] = [new Uint8Array(sticker.webp), STORE];
  });
  if (stickers[0]) files["tray_icon.png"] = [new Uint8Array(stickers[0].tray), STORE];
  files["README.txt"] = strToU8(`${README}\nPack: ${meta.title}\nAuthor: ${meta.author}\n`);
  return toBlob(files, "application/zip");
}

/** Why this tray can't be exported as an app-ready pack, or null if it can. */
export function packProblem(stickers: PackSticker[]): string | null {
  if (stickers.length < PACK_MIN) {
    const missing = PACK_MIN - stickers.length;
    return `A WhatsApp pack needs at least ${PACK_MIN} stickers. Add ${missing} more to export the Sticker Maker file.`;
  }
  if (stickers.length > PACK_MAX) {
    return `A WhatsApp pack can hold at most ${PACK_MAX} stickers.`;
  }
  const animated = stickers.filter((sticker) => sticker.animated).length;
  if (animated !== 0 && animated !== stickers.length) {
    return "A WhatsApp pack can't mix animated and still stickers. Remove one kind to export the Sticker Maker file.";
  }
  return null;
}

/**
 * Sticker Maker's .wastickers container. There is no published spec; this
 * mirrors the layout written by the actively maintained sticker-convert tool,
 * which is documented to import on both Android and iPhone: a zip with a 96x96
 * cover PNG, author.txt and title.txt (newline-terminated), then the stickers.
 */
export function buildWastickers(stickers: PackSticker[], meta: PackMeta): Blob {
  const files: Zippable = {
    "cover.png": [new Uint8Array(stickers[0].tray), FAST],
    "author.txt": [strToU8(`${meta.author.trim() || "Stickify"}\n`), FAST],
    "title.txt": [strToU8(`${meta.title.trim() || "Stickify pack"}\n`), FAST],
  };
  stickers.forEach((sticker, index) => {
    files[`sticker_${pad(index)}.webp`] = [new Uint8Array(sticker.webp), FAST];
  });
  return toBlob(files, "application/octet-stream");
}
