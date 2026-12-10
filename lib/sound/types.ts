/**
 * The editable description of a sticker's sound.
 *
 * A sticker's sound is a short list of layers mixed together: the video's own
 * audio, and a sound the user added (a voice recording, an audio file or a
 * sound from the library). Only the description lives here; the audio itself
 * is decoded on demand (see source.ts) and mixed in mix.ts.
 */

export interface SoundLayer {
  id: string;
  /** The video's own audio, or an added sound. */
  source: "original" | "clip";
  /** Which added sound this layer plays (clip layers only). */
  clipId?: string;
  /** Seconds into the sticker where it starts. */
  offset: number;
  /** The part of the sound in use, in the sound's own seconds. */
  trimStart: number;
  trimEnd: number;
  /** 1 = unchanged. */
  gain: number;
  fadeIn: number;
  fadeOut: number;
  muted: boolean;
  /**
   * The video's own audio only. Unset, it follows the picture trim: what is
   * shown is what is heard, and `offset`, `trimStart` and `trimEnd` are
   * ignored. True once its part or its starting moment was chosen by hand.
   */
  custom?: boolean;
}

export interface SoundSettings {
  layers: SoundLayer[];
  /** Bring quiet or loud sounds to a comfortable, even level. */
  evenLoudness: boolean;
}

export type SoundClipOrigin = "recording" | "file" | "library";

/** Where a library sound came from, shown next to it as its attribution. */
export interface SoundCredit {
  provider: "myinstants";
  name: string;
  pageUrl: string;
}

/** A sound the user added: the file itself plus what the editor needs to show it. */
export interface SoundClip {
  id: string;
  name: string;
  origin: SoundClipOrigin;
  blob: Blob;
  /** Seconds. */
  duration: number;
  /** Loudest level of each slice of the sound, 0..1, for drawing its waveform. */
  peaks: Float32Array;
  credit?: SoundCredit;
}

export const EMPTY_SOUND: SoundSettings = { layers: [], evenLoudness: false };

export function newSoundId(): string {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}
