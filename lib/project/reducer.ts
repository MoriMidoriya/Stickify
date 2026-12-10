import {
  clampLayer,
  defaultClipLayer,
  followsPicture,
  layerLength,
  maxLayerLength,
  originalLayer,
  type PictureSpan,
} from "@/lib/sound/timeline";
import type { SoundClip, SoundLayer } from "@/lib/sound/types";
import {
  MAX_CAPTION_SCALE,
  MAX_ZOOM,
  MIN_CAPTION_SCALE,
  MIN_ZOOM,
  captionColor,
} from "@/lib/sticker/render";
import type { PictureSettings, StickerProject } from "./types";

/**
 * Every change to a sticker's settings goes through here, so the rules that
 * tie picture and sound together are applied in one place: a sound can
 * never outlast a moving picture, and there is one added sound at a time.
 */

export type ProjectAction =
  /** A new file was opened: start over, keeping framing and frame rate. */
  | { type: "open"; animated: boolean; end: number; ownSoundSeconds: number; layerId: string }
  /** A saved sticker was reopened. */
  | { type: "restore"; project: StickerProject }
  | { type: "picture"; patch: Partial<PictureSettings> }
  /** Add a sound, replacing the one added before. */
  | { type: "addClip"; clip: SoundClip; layerId: string }
  | { type: "layer"; id: string; patch: Partial<Omit<SoundLayer, "id" | "source" | "clipId">> }
  | { type: "removeLayer"; id: string }
  | { type: "evenLoudness"; value: boolean };

function span(project: Pick<StickerProject, "animated" | "picture">): PictureSpan {
  return project.animated
    ? { animated: true, start: project.picture.start, end: project.picture.end }
    : { animated: false, start: 0, end: 0 };
}

/** How long the sound a layer plays is: the video's own audio, or the added sound. */
function sourceDuration(project: StickerProject, layer: SoundLayer): number {
  if (layer.source === "original") return project.ownSoundSeconds;
  return project.clips.find((clip) => clip.id === layer.clipId)?.duration ?? 0;
}

function between(value: number, min: number, max: number, fallback: number): number {
  return Number.isFinite(value) ? Math.min(Math.max(value, min), max) : fallback;
}

/**
 * Apply a change to the picture settings and keep its numbers in range.
 * (How far the picture may be moved depends on its shape, which only the
 * renderer knows; it applies that limit itself.)
 */
function tidyPicture(picture: PictureSettings, patch: Partial<PictureSettings>): PictureSettings {
  const next = { ...picture, ...patch };
  // "Fit" and "crop" are starting points: choosing the other one starts over.
  if (patch.fit !== undefined && patch.fit !== picture.fit) {
    next.zoom = patch.zoom ?? 1;
    next.offsetX = patch.offsetX ?? 0;
    next.offsetY = patch.offsetY ?? 0;
  }
  next.zoom = between(next.zoom, MIN_ZOOM, MAX_ZOOM, 1);
  next.offsetX = between(next.offsetX, -MAX_ZOOM, MAX_ZOOM, 0);
  next.offsetY = between(next.offsetY, -MAX_ZOOM, MAX_ZOOM, 0);
  next.captionScale = between(next.captionScale, MIN_CAPTION_SCALE, MAX_CAPTION_SCALE, 1);
  next.captionColor = captionColor(next.captionColor);
  next.topTextShift = between(next.topTextShift, 0, 1, 0);
  next.bottomTextShift = between(next.bottomTextShift, 0, 1, 0);
  return next;
}

/** Keep every layer valid for the current picture and sounds. */
function clampLayers(project: StickerProject, layers: SoundLayer[]): SoundLayer[] {
  const picture = span(project);
  return layers.map((layer) => clampLayer(layer, sourceDuration(project, layer), picture));
}

export function projectReducer(state: StickerProject, action: ProjectAction): StickerProject {
  switch (action.type) {
    case "open":
      return {
        animated: action.animated,
        picture: {
          ...state.picture,
          // Zoom, position and caption placement belong to the picture that was open.
          zoom: 1,
          offsetX: 0,
          offsetY: 0,
          start: 0,
          end: action.end,
          topText: "",
          bottomText: "",
          topTextShift: 0,
          bottomTextShift: 0,
        },
        sound: {
          layers: action.ownSoundSeconds > 0 ? [originalLayer(action.layerId)] : [],
          evenLoudness: false,
        },
        clips: [],
        ownSoundSeconds: Math.max(0, action.ownSoundSeconds),
      };

    case "restore":
      return action.project;

    case "picture": {
      const next = { ...state, picture: tidyPicture(state.picture, action.patch) };
      const before = maxLayerLength(span(state));
      const after = maxLayerLength(span(next));
      if (before === after) return next;
      const layers = state.sound.layers.map((layer) => {
        // A sound that filled the whole sticker keeps filling it when the trim grows.
        // (The video's own sound does that by itself while it follows the picture.)
        const filled = !followsPicture(layer) && layerLength(layer) >= before - 0.011;
        return filled ? { ...layer, trimEnd: layer.trimStart + after } : layer;
      });
      return { ...next, sound: { ...state.sound, layers: clampLayers(next, layers) } };
    }

    case "addClip": {
      const kept = state.sound.layers.filter((layer) => layer.source !== "clip");
      const layer = defaultClipLayer(action.layerId, action.clip.id, action.clip.duration, span(state));
      return {
        ...state,
        clips: [action.clip],
        sound: { ...state.sound, layers: [...kept, layer] },
      };
    }

    case "layer": {
      const layers = state.sound.layers.map((layer) =>
        layer.id === action.id ? { ...layer, ...action.patch } : layer,
      );
      return { ...state, sound: { ...state.sound, layers: clampLayers(state, layers) } };
    }

    case "removeLayer": {
      // The video's own sound is switched off, never removed.
      const layers = state.sound.layers.filter(
        (layer) => layer.id !== action.id || layer.source === "original",
      );
      const used = new Set(layers.map((layer) => layer.clipId));
      return {
        ...state,
        clips: state.clips.filter((clip) => used.has(clip.id)),
        sound: { ...state.sound, layers },
      };
    }

    case "evenLoudness":
      return { ...state, sound: { ...state.sound, evenLoudness: action.value } };
  }
}

/** Whether the sticker has any sound that would be heard. */
export function hasSound(project: Pick<StickerProject, "sound">): boolean {
  return project.sound.layers.some((layer) => !layer.muted && layer.gain > 0);
}
