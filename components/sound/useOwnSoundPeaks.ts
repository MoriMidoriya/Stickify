"use client";

import { useEffect, useState } from "react";
import type { LoadedMedia } from "@/lib/media/loadMedia";
import { readSoundPeaks } from "@/lib/sound/clip";

/**
 * The waveform of the open video's own sound, for choosing which part of it
 * to use. Read once per file, in the background; null until it is ready (and
 * for files without sound).
 */
export function useOwnSoundPeaks(media: LoadedMedia): Float32Array | null {
  const [read, setRead] = useState<{ media: LoadedMedia; peaks: Float32Array } | null>(null);

  useEffect(() => {
    const audio = media.audio;
    if (!audio) return;
    const controller = new AbortController();
    readSoundPeaks(audio, controller.signal)
      .then((peaks) => {
        if (!controller.signal.aborted) setRead({ media, peaks });
      })
      // Closing the file mid-read ends up here; the waveform simply stays flat.
      .catch(() => {});
    return () => controller.abort();
  }, [media]);

  return read && read.media === media ? read.peaks : null;
}
