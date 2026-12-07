"use client";

import { useEffect, useState } from "react";
import type { LoadedMedia } from "@/lib/media/loadMedia";
import type { StickerProject } from "@/lib/project/types";
import { pictureSpan, renderProjectMix } from "@/lib/sound/clip";
import { stickerLength } from "@/lib/sound/timeline";

/** Wait this long after the last change before mixing, so dragging a slider stays smooth. */
const SETTLE_MS = 160;

/**
 * The sticker's sound as it currently stands, re-mixed shortly after every
 * change, for the editor preview. `mix` is null while there is no sound.
 */
export function useSoundMix(media: LoadedMedia, project: StickerProject) {
  const { picture, sound, clips } = project;
  const { start, end } = picture;
  const [mix, setMix] = useState<AudioBuffer | null>(null);

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      renderProjectMix({ media, start, end, sound, clips })
        .catch((error) => {
          console.error(error);
          return null;
        })
        .then((next) => {
          if (!cancelled) setMix(next);
        });
    }, SETTLE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [media, start, end, sound, clips]);

  return {
    mix,
    /** Seconds the sound runs; 0 when the sticker is silent. */
    length: stickerLength(pictureSpan(media, start, end), sound.layers),
  };
}
