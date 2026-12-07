import { strToU8, zipSync, type Zippable } from "fflate";
import { STICKER_SIZE } from "@/lib/sticker/render";
import { stillToAnimatedWebP } from "@/lib/sticker/webpMux";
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

const SOUND_README = `
Sound
  NN.m4a / NN.wav  the sound of sticker NN, for stickers that have one

  Sticker apps and pack files can't attach sound yet: WhatsApp only does that
  in its own sticker maker. To send sticker NN with its sound, open a chat in
  WhatsApp, tap the sticker icon, then Create, pick the picture, tap the audio
  button and import the NN sound file. Or make "clip with sound" in Stickify,
  which carries the sound already.
`;

export function buildPackZip(stickers: PackSticker[], meta: PackMeta): Blob {
  const files: Zippable = {};
  let sounds = 0;
  stickers.forEach((sticker, index) => {
    files[`${pad(index)}.webp`] = [new Uint8Array(sticker.webp), STORE];
    if (sticker.sound) {
      // Named after its sticker, so it is clear which sound belongs to which.
      files[`${pad(index)}.${sticker.soundExtension ?? "m4a"}`] = [new Uint8Array(sticker.sound), STORE];
      sounds += 1;
    }
  });
  if (stickers[0]) files["tray_icon.png"] = [new Uint8Array(stickers[0].tray), STORE];
  files["README.txt"] = strToU8(
    `${README}${sounds > 0 ? SOUND_README : ""}\nPack: ${meta.title}\nAuthor: ${meta.author}\n`,
  );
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
  return null;
}

export interface PreparedPack {
  /** True when the pack is installed as an animated pack. */
  animated: boolean;
  /** One WebP per sticker, in order, all of the same kind. */
  files: Uint8Array[];
  /** How many still stickers were wrapped as two-frame animations. */
  wrappedStills: number;
}

/**
 * Make a tray installable as one WhatsApp pack. WhatsApp refuses packs that mix
 * still and animated stickers, so if any sticker is animated the stills are
 * wrapped as animations that simply do not move.
 */
export function preparePack(stickers: PackSticker[]): PreparedPack {
  const animated = stickers.some((sticker) => sticker.animated);
  let wrappedStills = 0;
  const files = stickers.map((sticker) => {
    const bytes = new Uint8Array(sticker.webp);
    if (!animated || sticker.animated) return bytes;
    wrappedStills += 1;
    return stillToAnimatedWebP(bytes, STICKER_SIZE);
  });
  return { animated, files, wrappedStills };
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
  preparePack(stickers).files.forEach((bytes, index) => {
    files[`sticker_${pad(index)}.webp`] = [bytes, FAST];
  });
  return toBlob(files, "application/octet-stream");
}
