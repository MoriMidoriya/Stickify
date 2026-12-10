import type { SoundClip, SoundSettings } from "@/lib/sound/types";
import { DEFAULT_CAPTION_COLOR, type FitMode, type StickerStyle } from "@/lib/sticker/render";
import type { FpsOption } from "@/lib/stickerConverter";

/**
 * A project is one sticker's editable state: how the picture is framed and
 * trimmed, what it sounds like, and the sounds that were added to it.
 */

export interface PictureSettings {
  fit: FitMode;
  /** 1 = as `fit` places the picture; larger zooms in, smaller shrinks it. */
  zoom: number;
  /** How far the picture is moved from the middle, as fractions of the sticker's size. */
  offsetX: number;
  offsetY: number;
  /** Trim range in seconds (unused for still images). */
  start: number;
  end: number;
  fps: FpsOption;
  topText: string;
  bottomText: string;
  /** 1 = the automatic caption size. */
  captionScale: number;
  /** Caption colour as #rrggbb. */
  captionColor: string;
  /** How far each caption is moved from its edge towards the middle, 0..1. */
  topTextShift: number;
  bottomTextShift: number;
}

/** What the renderer needs to draw a sticker with these settings. */
export function stickerStyle(picture: PictureSettings, fontFamily: string): StickerStyle {
  return {
    fit: picture.fit,
    zoom: picture.zoom,
    offsetX: picture.offsetX,
    offsetY: picture.offsetY,
    topText: picture.topText,
    bottomText: picture.bottomText,
    fontFamily,
    captionScale: picture.captionScale,
    captionColor: picture.captionColor,
    topTextShift: picture.topTextShift,
    bottomTextShift: picture.bottomTextShift,
  };
}

/**
 * Settings saved by an earlier version lack the newer fields; this fills
 * them in with the values that draw the sticker exactly as it was.
 */
export function completePicture(saved: Partial<PictureSettings>): PictureSettings {
  return { ...INITIAL_PICTURE, ...saved };
}

export interface StickerProject {
  /** False when the open file is a still image. */
  animated: boolean;
  picture: PictureSettings;
  sound: SoundSettings;
  clips: SoundClip[];
  /** Seconds of sound the open file has of its own; 0 when it has none. */
  ownSoundSeconds: number;
}

export const INITIAL_PICTURE: PictureSettings = {
  fit: "fit",
  zoom: 1,
  offsetX: 0,
  offsetY: 0,
  start: 0,
  end: 0,
  fps: 15,
  topText: "",
  bottomText: "",
  captionScale: 1,
  captionColor: DEFAULT_CAPTION_COLOR,
  topTextShift: 0,
  bottomTextShift: 0,
};

export const INITIAL_PROJECT: StickerProject = {
  animated: false,
  picture: INITIAL_PICTURE,
  sound: { layers: [], evenLoudness: false },
  clips: [],
  ownSoundSeconds: 0,
};
