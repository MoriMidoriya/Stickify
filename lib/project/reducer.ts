import {
  clampLayer,
  defaultClipLayer,
  layerLength,
  maxLayerLength,
  originalLayer,
  type PictureSpan,
} from "@/lib/sound/timeline";
import type { SoundClip, SoundLayer } from "@/lib/sound/types";
import type { PictureSettings, StickerProject } from "./types";

/**
 * Every change to a sticker's settings goes through here, so the rules that
 * tie picture and sound together are applied in one place: an added sound can
 * never outlast a moving picture, and there is one added sound at a time.
 */

export type ProjectAction =
  /** A new file was opened: start over, keeping framing and frame rate. */
  | { type: "open"; animated: boolean; end: number; hasAudio: boolean; layerId: string }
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

function clipDuration(clips: readonly SoundClip[], layer: SoundLayer): number {
  return clips.find((clip) => clip.id === layer.clipId)?.duration ?? 0;
}

/** Keep every layer valid for the current picture and sounds. */
function clampLayers(project: StickerProject, layers: SoundLayer[]): SoundLayer[] {
  const picture = span(project);
  return layers.map((layer) => clampLayer(layer, clipDuration(project.clips, layer), picture));
}

export function projectReducer(state: StickerProject, action: ProjectAction): StickerProject {
  switch (action.type) {
    case "open":
      return {
        animated: action.animated,
        picture: { ...state.picture, start: 0, end: action.end, topText: "", bottomText: "" },
        sound: {
          layers: action.hasAudio ? [originalLayer(action.layerId)] : [],
          evenLoudness: false,
        },
        clips: [],
      };

    case "restore":
      return action.project;

    case "picture": {
      const next = { ...state, picture: { ...state.picture, ...action.patch } };
      const before = maxLayerLength(span(state));
      const after = maxLayerLength(span(next));
      if (before === after) return next;
      const layers = state.sound.layers.map((layer) => {
        // A sound that filled the whole sticker keeps filling it when the trim grows.
        const filled = layer.source === "clip" && layerLength(layer) >= before - 0.011;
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
