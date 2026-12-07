import type { SoundClip, SoundSettings } from "@/lib/sound/types";
import type { FitMode } from "@/lib/sticker/render";
import type { FpsOption } from "@/lib/stickerConverter";

/**
 * A project is one sticker's editable state: how the picture is framed and
 * trimmed, what it sounds like, and the sounds that were added to it.
 */

export interface PictureSettings {
  fit: FitMode;
  /** Trim range in seconds (unused for still images). */
  start: number;
  end: number;
  fps: FpsOption;
  topText: string;
  bottomText: string;
}

export interface StickerProject {
  /** False when the open file is a still image. */
  animated: boolean;
  picture: PictureSettings;
  sound: SoundSettings;
  clips: SoundClip[];
}

export const INITIAL_PICTURE: PictureSettings = {
  fit: "fit",
  start: 0,
  end: 0,
  fps: 15,
  topText: "",
  bottomText: "",
};

export const INITIAL_PROJECT: StickerProject = {
  animated: false,
  picture: INITIAL_PICTURE,
  sound: { layers: [], evenLoudness: false },
  clips: [],
};
