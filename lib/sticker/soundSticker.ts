import { OGG_OPUS_MIME, encodeOgg } from "@/lib/sound/encode";
import type { StickerResult } from "@/lib/stickerConverter";
import { setWebpExif, stickerExif } from "./metadata";
import { STICKER_SIZE } from "./render";
import { stillToAnimatedWebP } from "./webpMux";

/**
 * A sound sticker the way WhatsApp sends one: the animated sticker picture,
 * and its sound as a separate voice-note file. The picture's metadata holds
 * the sound's hash, which is how WhatsApp knows the two belong together.
 */
export interface SoundSticker {
  webp: Uint8Array;
  audio: Uint8Array;
  mimetype: string;
  /** Length of the sound. */
  seconds: number;
  /** Width and height of the picture in pixels. */
  side: number;
}

/** WhatsApp's own limits for a sound sticker (WAWebSoundStickerUtils in WhatsApp Web). */
export const SOUND_STICKER_MAX_BYTES = 1_000_000;
export const SOUND_STICKER_MAX_SECONDS = 30;

/** Shown in WhatsApp as the pack the sticker came from. */
const PACK = { packId: "app.stickify.sound", packName: "Stickify", publisher: "Stickify", emojis: ["🔊"] };

export class SoundStickerError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SoundStickerError";
  }
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

async function encodeSound(sound: AudioBuffer): Promise<Uint8Array> {
  // 48 kbit/s mono is clear for voices and memes; long sounds step down to stay under the limit.
  for (const bitrate of [48_000, 32_000, 20_000]) {
    let audio: Uint8Array;
    try {
      audio = await encodeOgg(sound, bitrate);
    } catch {
      throw new SoundStickerError(
        "This browser can't make the sound file WhatsApp needs. Use Chrome, Edge or Brave on a computer.",
      );
    }
    if (audio.length <= SOUND_STICKER_MAX_BYTES) return audio;
  }
  throw new SoundStickerError("The sound is too long for a WhatsApp sticker. Shorten it and try again.");
}

export async function buildSoundSticker(sticker: StickerResult, sound: AudioBuffer): Promise<SoundSticker> {
  if (sound.duration > SOUND_STICKER_MAX_SECONDS) {
    throw new SoundStickerError("The sound is too long for a WhatsApp sticker. Shorten it and try again.");
  }
  const audio = await encodeSound(sound);
  // Hash a copy: digest() needs a plain ArrayBuffer view, not one that may be shared.
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", audio.slice()));

  const picture = new Uint8Array(await sticker.blob.arrayBuffer());
  // WhatsApp sends sound stickers as animated ones, so a still becomes an animation that doesn't move.
  const animated = sticker.animated ? picture : stillToAnimatedWebP(picture, STICKER_SIZE);
  const webp = setWebpExif(animated, stickerExif({ ...PACK, soundSha256: toBase64(hash) }));
  if (webp.length > SOUND_STICKER_MAX_BYTES) {
    throw new SoundStickerError("The sticker is too large for WhatsApp. Shorten the clip and create it again.");
  }

  return { webp, audio, mimetype: OGG_OPUS_MIME, seconds: sound.duration, side: STICKER_SIZE };
}
