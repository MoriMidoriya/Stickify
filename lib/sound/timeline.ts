import type { SoundLayer } from "./types";

/**
 * Where each sound sits in time. Pure arithmetic, no audio APIs, so it can be
 * unit tested and shared by the editor, the preview and the export.
 */

/** A still image has no length of its own: it lasts as long as its sound, up to this. */
export const STILL_SOUND_MAX_SECONDS = 10;
/** WhatsApp's sticker maker keeps about this much of a clip. */
export const WHATSAPP_SOUND_SECONDS = 5;
/** The shortest piece of a sound that can be selected. */
export const MIN_SOUND_SECONDS = 0.1;
export const MAX_FADE_SECONDS = 2;
/** 2 = twice as loud as the file. */
export const MAX_GAIN = 2;

/** The part of the picture the sticker shows. */
export interface PictureSpan {
  /** False for still images. */
  animated: boolean;
  start: number;
  end: number;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(Math.max(value, min), Math.max(min, max));
}

/** Round to milliseconds, so stored settings stay readable and comparable. */
function tidy(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/** How much of its sound a layer uses, in seconds. */
export function layerLength(layer: SoundLayer): number {
  return Math.max(0, layer.trimEnd - layer.trimStart);
}

/** Whether a layer contributes anything to the mix. */
export function isAudible(layer: SoundLayer): boolean {
  return !layer.muted && layer.gain > 0 && layerLength(layer) > 0;
}

/** Whether a layer is the video's own sound, still tied to the picture trim. */
export function followsPicture(layer: SoundLayer): boolean {
  return layer.source === "original" && !layer.custom;
}

/**
 * The layer as the mixer should play it. The video's own sound follows the
 * picture trim (whatever part of the video the sticker shows is the part that
 * is heard) until its part or timing is chosen by hand.
 */
export function resolveLayer(layer: SoundLayer, picture: PictureSpan): SoundLayer {
  if (!followsPicture(layer)) return layer;
  return { ...layer, offset: 0, trimStart: picture.start, trimEnd: Math.max(picture.start, picture.end) };
}

/**
 * How long the sticker's sound runs, in seconds. A moving sticker's sound is
 * as long as the picture. A still image lasts as long as its sound.
 */
export function stickerLength(picture: PictureSpan, layers: readonly SoundLayer[]): number {
  if (picture.animated) return Math.max(0, picture.end - picture.start);
  let longest = 0;
  for (const layer of layers) {
    if (layer.source !== "clip" || !isAudible(layer)) continue;
    longest = Math.max(longest, Math.max(0, layer.offset) + layerLength(layer));
  }
  return Math.min(STILL_SOUND_MAX_SECONDS, longest);
}

/**
 * The longest stretch of a sound that can be used. On a moving sticker
 * it can't outlast the picture; on a still image it can run to the still limit.
 */
export function maxLayerLength(picture: PictureSpan): number {
  return picture.animated
    ? Math.max(MIN_SOUND_SECONDS, picture.end - picture.start)
    : STILL_SOUND_MAX_SECONDS;
}

/**
 * Keep a layer's numbers inside what its sound and the sticker allow.
 * `sourceDuration` is the length of the layer's sound: the added sound, or
 * the video's own audio.
 */
export function clampLayer(layer: SoundLayer, sourceDuration: number, picture: PictureSpan): SoundLayer {
  // Fades keep the length that was asked for, even while the sound is shorter
  // than that: fitFades() shortens them when it is played, and they are whole
  // again as soon as the selection grows back.
  const fadeIn = tidy(clamp(layer.fadeIn, 0, MAX_FADE_SECONDS));
  const fadeOut = tidy(clamp(layer.fadeOut, 0, MAX_FADE_SECONDS));

  if (followsPicture(layer)) {
    // Its part and position come from the picture; only volume and fades are its own.
    return { ...layer, gain: clamp(layer.gain, 0, MAX_GAIN), fadeIn, fadeOut };
  }
  const duration = Math.max(0, sourceDuration);
  const shortest = Math.min(MIN_SOUND_SECONDS, duration);
  const longest = maxLayerLength(picture);

  const trimStart = clamp(layer.trimStart, 0, duration - shortest);
  const trimEnd = clamp(layer.trimEnd, trimStart + shortest, Math.min(duration, trimStart + longest));
  const length = trimEnd - trimStart;

  // On a still image the sound may start late only as far as the still limit allows.
  const room = picture.animated ? longest - shortest : STILL_SOUND_MAX_SECONDS - length;
  const offset = clamp(layer.offset, 0, room);

  return {
    ...layer,
    trimStart: tidy(trimStart),
    trimEnd: tidy(trimEnd),
    offset: tidy(offset),
    gain: clamp(layer.gain, 0, MAX_GAIN),
    fadeIn,
    fadeOut,
  };
}

/**
 * The fades as they are actually played over `length` seconds of sound: each
 * at most MAX_FADE_SECONDS, and shortened in proportion when together they
 * are longer than the sound.
 */
export function fitFades(fadeIn: number, fadeOut: number, length: number): { fadeIn: number; fadeOut: number } {
  let fitIn = clamp(fadeIn, 0, MAX_FADE_SECONDS);
  let fitOut = clamp(fadeOut, 0, MAX_FADE_SECONDS);
  const room = Math.max(0, length);
  if (fitIn + fitOut > room) {
    const scale = room / (fitIn + fitOut);
    fitIn *= scale;
    fitOut *= scale;
  }
  return { fadeIn: fitIn, fadeOut: fitOut };
}

/** A new layer for an added sound: from its beginning, at the start of the sticker. */
export function defaultClipLayer(
  id: string,
  clipId: string,
  clipDuration: number,
  picture: PictureSpan,
): SoundLayer {
  return clampLayer(
    {
      id,
      source: "clip",
      clipId,
      offset: 0,
      trimStart: 0,
      trimEnd: Math.min(clipDuration, maxLayerLength(picture)),
      gain: 1,
      fadeIn: 0,
      fadeOut: 0,
      muted: false,
    },
    clipDuration,
    picture,
  );
}

export function originalLayer(id: string): SoundLayer {
  return {
    id,
    source: "original",
    offset: 0,
    trimStart: 0,
    trimEnd: 0,
    gain: 1,
    fadeIn: 0,
    fadeOut: 0,
    muted: false,
  };
}

/** Exactly what the mixer plays for one layer. */
export interface Placement {
  /** Seconds into the mix where the layer starts. */
  at: number;
  /** Seconds into the layer's own sound where playback starts. */
  sourceStart: number;
  /** Seconds played. */
  length: number;
  gain: number;
  fadeIn: number;
  fadeOut: number;
}

/**
 * Fit a layer into a mix of `total` seconds: anything that would run past the
 * end is cut, and fades are shortened to fit what remains. Returns null when
 * nothing of the layer would be heard.
 */
export function placeLayer(layer: SoundLayer, total: number): Placement | null {
  if (!isAudible(layer) || !(total > 0)) return null;
  const at = Math.max(0, layer.offset);
  const length = Math.min(layerLength(layer), total - at);
  if (!(length > 0.001)) return null;

  const { fadeIn, fadeOut } = fitFades(layer.fadeIn, layer.fadeOut, length);
  return {
    at,
    sourceStart: Math.max(0, layer.trimStart),
    length,
    gain: Math.min(Math.max(0, layer.gain), MAX_GAIN),
    fadeIn,
    fadeOut,
  };
}

/** A point on a layer's volume curve: at `time` seconds into the mix the volume is `value`. */
export interface EnvelopePoint {
  time: number;
  value: number;
}

/** The volume curve of a placed layer, as straight lines between these points. */
export function envelope(placement: Placement): EnvelopePoint[] {
  const { at, length, gain, fadeIn, fadeOut } = placement;
  const points: EnvelopePoint[] = [{ time: at, value: fadeIn > 0 ? 0 : gain }];
  if (fadeIn > 0) points.push({ time: at + fadeIn, value: gain });
  if (fadeOut > 0) {
    if (at + length - fadeOut > points[points.length - 1].time) {
      points.push({ time: at + length - fadeOut, value: gain });
    }
    points.push({ time: at + length, value: 0 });
  } else {
    points.push({ time: at + length, value: gain });
  }
  return points;
}

/** Whether WhatsApp's sticker maker would cut the end of this sound off. */
export function exceedsWhatsApp(total: number): boolean {
  return total > WHATSAPP_SOUND_SECONDS + 0.01;
}
