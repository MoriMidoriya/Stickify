import type { LoadedMedia } from "@/lib/media/loadMedia";
import { renderMix, type MixLayer } from "./mix";
import { computePeaks } from "./peaks";
import { SoundError, soundSourceFor, type SoundSource } from "./source";
import { resolveLayer, stickerLength, type PictureSpan } from "./timeline";
import { newSoundId, type SoundClip, type SoundClipOrigin, type SoundCredit, type SoundSettings } from "./types";

/** Added sounds: opening them for the editor, and mixing a sticker's sound. */

/** Larger audio files are refused; a sticker uses ten seconds at most. */
export const MAX_SOUND_FILE_BYTES = 60 * 1024 * 1024;
/** How many bars the waveform is drawn with. */
const WAVEFORM_BUCKETS = 240;
/** The waveform is read in pieces of about this many seconds, to keep memory flat. */
const WAVEFORM_CHUNK_SECONDS = 20;
/** Past this point a very long file's waveform is left flat rather than read to the end. */
const WAVEFORM_MAX_SECONDS = 15 * 60;

/**
 * The waveform of a whole sound: the loudest level of each of its slices.
 * Reading stops early (leaving the rest flat) once `signal` is aborted.
 */
export async function readSoundPeaks(
  source: SoundSource,
  signal?: AbortSignal,
  buckets: number = WAVEFORM_BUCKETS,
): Promise<Float32Array> {
  const peaks = new Float32Array(buckets);
  const bucketSeconds = source.duration / buckets;
  if (!(bucketSeconds > 0)) return peaks;
  const perChunk = Math.max(1, Math.floor(WAVEFORM_CHUNK_SECONDS / bucketSeconds));

  for (let first = 0; first < buckets; first += perChunk) {
    if (signal?.aborted) break;
    const count = Math.min(perChunk, buckets - first);
    const start = first * bucketSeconds;
    if (start >= WAVEFORM_MAX_SECONDS) break;
    const audio = await source.decode(start, start + count * bucketSeconds);
    const channels = Array.from({ length: audio.numberOfChannels }, (_, index) =>
      audio.getChannelData(index),
    );
    peaks.set(computePeaks(channels, count), first);
  }
  return peaks;
}

/** Open a recording or audio file as a sound that can be added to a sticker. */
export async function loadSoundClip(
  blob: Blob,
  name: string,
  origin: SoundClipOrigin,
  credit?: SoundCredit,
  /** Reuse an id when reopening a saved sticker, so its settings still point at this sound. */
  id: string = newSoundId(),
): Promise<SoundClip> {
  if (blob.size > MAX_SOUND_FILE_BYTES) {
    throw new SoundError("That audio file is larger than 60 MB. Try a shorter one.");
  }
  const source = await soundSourceFor(blob);
  if (!(source.duration > 0.05)) throw new SoundError("That sound is too short to use.");
  let peaks: Float32Array;
  try {
    peaks = await readSoundPeaks(source);
  } catch {
    throw new SoundError("Couldn't read that audio file. Try an MP3, M4A, WAV or OGG file.");
  }
  return { id, name, origin, blob, duration: source.duration, peaks, credit };
}

export interface ProjectMixRequest {
  media: LoadedMedia;
  /** The picture trim, in seconds. */
  start: number;
  end: number;
  sound: SoundSettings;
  clips: readonly SoundClip[];
}

export function pictureSpan(media: LoadedMedia, start: number, end: number): PictureSpan {
  return media.kind === "still" ? { animated: false, start: 0, end: 0 } : { animated: true, start, end };
}

/** The finished sound of a sticker, or null when it has none. */
export async function renderProjectMix(request: ProjectMixRequest): Promise<AudioBuffer | null> {
  const { media, sound, clips } = request;
  const picture = pictureSpan(media, request.start, request.end);
  const duration = stickerLength(picture, sound.layers);
  if (!(duration > 0)) return null;

  const layers: MixLayer[] = [];
  for (const layer of sound.layers) {
    if (layer.source === "original") {
      if (media.audio) layers.push({ layer: resolveLayer(layer, picture), source: media.audio });
      continue;
    }
    const clip = clips.find((candidate) => candidate.id === layer.clipId);
    if (clip) layers.push({ layer, source: await soundSourceFor(clip.blob) });
  }
  return renderMix({ layers, duration, evenLoudness: sound.evenLoudness });
}
