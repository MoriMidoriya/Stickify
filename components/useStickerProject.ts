"use client";

import { useReducer, useRef, useState } from "react";
import { toast } from "sonner";
import type { LoadedMedia } from "@/lib/media/loadMedia";
import { projectReducer, type ProjectAction } from "@/lib/project/reducer";
import { INITIAL_PROJECT, type PictureSettings, type StickerProject } from "@/lib/project/types";
import { loadSoundClip } from "@/lib/sound/clip";
import { SoundError } from "@/lib/sound/source";
import { newSoundId, type SoundClipOrigin, type SoundCredit, type SoundLayer } from "@/lib/sound/types";
import { DEFAULT_STICKER_SECONDS } from "@/lib/stickerConverter";

export type LayerPatch = Extract<ProjectAction, { type: "layer" }>["patch"];

/**
 * The open sticker's editable state: picture settings, sound settings and the
 * sounds added to it. All changes go through one reducer (lib/project/reducer).
 */
export function useStickerProject() {
  const [project, dispatch] = useReducer(projectReducer, INITIAL_PROJECT);
  const [addingSound, setAddingSound] = useState(false);
  // Counts opened files, so a sound still loading for the previous file is dropped.
  const generation = useRef(0);

  /** Start over for a newly opened file. */
  function open(media: LoadedMedia) {
    generation.current += 1;
    dispatch({
      type: "open",
      animated: media.kind !== "still",
      end: Math.min(media.duration, DEFAULT_STICKER_SECONDS),
      ownSoundSeconds: media.audio?.duration ?? 0,
      layerId: newSoundId(),
    });
  }

  /** Replace everything with a saved sticker's state. */
  function restore(saved: StickerProject) {
    generation.current += 1;
    dispatch({ type: "restore", project: saved });
  }

  /**
   * Add a recording, an audio file or a library sound as the sticker's added
   * sound. Problems are shown to the user; resolves true when it was added.
   */
  async function addSound(
    blob: Blob,
    name: string,
    origin: SoundClipOrigin,
    credit?: SoundCredit,
  ): Promise<boolean> {
    const startedFor = generation.current;
    setAddingSound(true);
    try {
      const clip = await loadSoundClip(blob, name, origin, credit);
      if (generation.current !== startedFor) return false;
      dispatch({ type: "addClip", clip, layerId: newSoundId() });
      return true;
    } catch (error) {
      if (generation.current !== startedFor) return false;
      if (!(error instanceof SoundError)) console.error(error);
      toast.error(error instanceof SoundError ? error.message : "Couldn't add that sound. Please try again.");
      return false;
    } finally {
      setAddingSound(false);
    }
  }

  return {
    project,
    addingSound,
    open,
    restore,
    addSound,
    changePicture: (patch: Partial<PictureSettings>) => dispatch({ type: "picture", patch }),
    changeLayer: (id: SoundLayer["id"], patch: LayerPatch) => dispatch({ type: "layer", id, patch }),
    removeLayer: (id: SoundLayer["id"]) => dispatch({ type: "removeLayer", id }),
    setEvenLoudness: (value: boolean) => dispatch({ type: "evenLoudness", value }),
  };
}

export type StickerProjectApi = ReturnType<typeof useStickerProject>;
