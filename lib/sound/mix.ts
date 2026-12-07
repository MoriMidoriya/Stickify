import { applyGain, fadeEdges, loudnessGain, measureLevel, softLimit } from "./peaks";
import type { SoundSource } from "./source";
import { envelope, placeLayer } from "./timeline";
import type { SoundLayer } from "./types";

/**
 * Turns the layers of a sticker's sound into one finished piece of audio.
 * The browser's offline audio engine does the mixing and resampling; nothing
 * is played while it runs.
 */

/** What phones and AAC encoders expect. */
export const MIX_SAMPLE_RATE = 48_000;
const MIX_CHANNELS = 2;

export interface MixLayer {
  /** Already resolved against the picture (see timeline.resolveLayer). */
  layer: SoundLayer;
  source: SoundSource;
}

export interface MixRequest {
  layers: MixLayer[];
  /** Length of the finished sound in seconds. */
  duration: number;
  evenLoudness: boolean;
}

/**
 * Mix the layers. Returns null when there is nothing to hear (no layers, or
 * all of them muted), so callers can treat "no sound" and "silent sticker"
 * the same way.
 */
export async function renderMix(request: MixRequest): Promise<AudioBuffer | null> {
  const { duration } = request;
  const placed = request.layers.flatMap(({ layer, source }) => {
    const placement = placeLayer(layer, duration);
    return placement ? [{ placement, source }] : [];
  });
  if (placed.length === 0) return null;

  const decoded = await Promise.all(
    placed.map(({ placement, source }) =>
      source.decode(placement.sourceStart, placement.sourceStart + placement.length),
    ),
  );

  const context = new OfflineAudioContext(
    MIX_CHANNELS,
    Math.max(1, Math.ceil(duration * MIX_SAMPLE_RATE)),
    MIX_SAMPLE_RATE,
  );
  placed.forEach(({ placement }, index) => {
    const player = context.createBufferSource();
    player.buffer = decoded[index];
    const volume = context.createGain();
    const [first, ...rest] = envelope(placement);
    volume.gain.setValueAtTime(first.value, first.time);
    for (const point of rest) volume.gain.linearRampToValueAtTime(point.value, point.time);
    player.connect(volume).connect(context.destination);
    player.start(placement.at, 0, placement.length);
  });
  const mixed = await context.startRendering();

  const channels = Array.from({ length: mixed.numberOfChannels }, (_, index) =>
    // A copy: the buffer's own memory isn't guaranteed to be writable in place.
    Float32Array.from(mixed.getChannelData(index)),
  );
  if (request.evenLoudness) applyGain(channels, loudnessGain(measureLevel(channels)));
  softLimit(channels);
  fadeEdges(channels, mixed.sampleRate);
  channels.forEach((channel, index) => mixed.copyToChannel(channel, index));
  return mixed;
}

/** The first `seconds` of a mix, with its new end faded so it doesn't click. */
export function trimMix(mix: AudioBuffer, seconds: number): AudioBuffer {
  const length = Math.max(1, Math.min(mix.length, Math.round(seconds * mix.sampleRate)));
  if (length >= mix.length) return mix;
  const out = new AudioBuffer({
    length,
    numberOfChannels: mix.numberOfChannels,
    sampleRate: mix.sampleRate,
  });
  const channels = Array.from({ length: mix.numberOfChannels }, (_, index) =>
    Float32Array.from(mix.getChannelData(index).subarray(0, length)),
  );
  fadeEdges(channels, mix.sampleRate);
  channels.forEach((channel, index) => out.copyToChannel(channel, index));
  return out;
}
