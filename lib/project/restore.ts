import type { LoadedMedia } from "@/lib/media/loadMedia";
import { loadSoundClip } from "@/lib/sound/clip";
import { clampLayer, originalLayer, type PictureSpan } from "@/lib/sound/timeline";
import { newSoundId, type SoundClip } from "@/lib/sound/types";
import type { LoadedProject, ProjectRecord, StoredClipInfo } from "./store";
import { completePicture, type StickerProject } from "./types";

/** Converting between the editor's live state and what is saved. */

/** The saved form of a project's settings (everything except the files). */
export function snapshot(
  project: StickerProject,
): Pick<ProjectRecord, "animated" | "picture" | "sound" | "clips"> {
  return {
    animated: project.animated,
    picture: project.picture,
    sound: project.sound,
    clips: project.clips.map(
      ({ id, name, origin, duration, credit }): StoredClipInfo => ({ id, name, origin, duration, credit }),
    ),
  };
}

/**
 * Rebuild the editor state of a saved project for its freshly opened source.
 *
 * Everything is checked against what was actually loaded, because the saved
 * settings may no longer fit: an added sound may have been lost by the
 * browser, or the user may have picked a different file as the "original".
 */
export async function rebuildProject(saved: LoadedProject, media: LoadedMedia): Promise<StickerProject> {
  const { record } = saved;
  const animated = media.kind !== "still";

  const clips: SoundClip[] = [];
  for (const info of record.clips) {
    const blob = saved.clips.get(info.id);
    if (!blob) continue;
    try {
      clips.push(await loadSoundClip(blob, info.name, info.origin, info.credit, info.id));
    } catch {
      // A sound that can no longer be read is dropped; the rest of the sticker still opens.
    }
  }

  const end = animated ? Math.min(Math.max(0, record.picture.end), media.duration) : 0;
  const start = animated ? Math.min(Math.max(0, record.picture.start), Math.max(0, end - 0.05)) : 0;
  const picture = { ...completePicture(record.picture), start, end: end > start ? end : media.duration };
  const span: PictureSpan = animated
    ? { animated: true, start: picture.start, end: picture.end }
    : { animated: false, start: 0, end: 0 };

  const layers = record.sound.layers.flatMap((layer) => {
    if (layer.source === "original") {
      return media.audio ? [clampLayer(layer, media.audio.duration, span)] : [];
    }
    const clip = clips.find((candidate) => candidate.id === layer.clipId);
    return clip ? [clampLayer(layer, clip.duration, span)] : [];
  });
  // A video with sound always has its own-sound layer, even if the saved copy predates it.
  if (media.audio && !layers.some((layer) => layer.source === "original")) {
    layers.unshift({ ...originalLayer(newSoundId()), muted: true });
  }
  const used = new Set(layers.map((layer) => layer.clipId));

  return {
    animated,
    picture,
    sound: { ...record.sound, layers },
    clips: clips.filter((clip) => used.has(clip.id)),
    ownSoundSeconds: media.audio?.duration ?? 0,
  };
}
