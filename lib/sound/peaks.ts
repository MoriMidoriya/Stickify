/**
 * Number crunching on raw audio samples: waveform data for the editor, and the
 * level adjustments the mixer applies. Pure functions over plain arrays, so
 * they run (and are tested) without any audio API.
 */

/** One channel of samples, each between -1 and 1. */
export type Samples = Float32Array;

/**
 * Reduce audio to `buckets` values for drawing a waveform: each value is the
 * loudest sample (0..1) in its slice, across all channels.
 */
export function computePeaks(channels: readonly Samples[], buckets: number): Float32Array {
  const peaks = new Float32Array(Math.max(0, buckets));
  const length = channels[0]?.length ?? 0;
  if (length === 0 || buckets <= 0) return peaks;

  for (let bucket = 0; bucket < buckets; bucket++) {
    const from = Math.floor((bucket * length) / buckets);
    const to = Math.max(from + 1, Math.floor(((bucket + 1) * length) / buckets));
    let peak = 0;
    for (const channel of channels) {
      for (let i = from; i < to && i < length; i++) {
        const value = Math.abs(channel[i]);
        if (value > peak) peak = value;
      }
    }
    peaks[bucket] = Math.min(1, peak);
  }
  return peaks;
}

export interface Level {
  /** Loudest sample, 0..1 (or above, when the audio clips). */
  peak: number;
  /** Average level (root mean square) of the parts that aren't silent. */
  rms: number;
}

/** Samples quieter than this are treated as silence when averaging. */
const SILENCE = 0.003;

export function measureLevel(channels: readonly Samples[]): Level {
  let peak = 0;
  let sum = 0;
  let counted = 0;
  for (const channel of channels) {
    for (let i = 0; i < channel.length; i++) {
      const value = Math.abs(channel[i]);
      if (value > peak) peak = value;
      // Pauses shouldn't make speech look quieter than it sounds.
      if (value > SILENCE) {
        sum += value * value;
        counted++;
      }
    }
  }
  return { peak, rms: counted > 0 ? Math.sqrt(sum / counted) : 0 };
}

/** About -17 dBFS: clearly audible on a phone speaker without being harsh. */
export const TARGET_RMS = 0.14;
/** Loudest sample allowed after levelling (about -1 dBFS). */
export const PEAK_CEILING = 0.89;
const MAX_BOOST = 8;
const MAX_CUT = 0.125;

/**
 * How much to multiply the audio by so it sits at a comfortable level without
 * its loudest moment clipping. 1 for silence, which no amount of gain helps.
 */
export function loudnessGain(level: Level, targetRms = TARGET_RMS, ceiling = PEAK_CEILING): number {
  if (!(level.rms > 0) || !(level.peak > 0)) return 1;
  const wanted = targetRms / level.rms;
  const allowed = ceiling / level.peak;
  return Math.min(MAX_BOOST, Math.max(MAX_CUT, Math.min(wanted, allowed)));
}

export function applyGain(channels: readonly Samples[], gain: number): void {
  if (gain === 1) return;
  for (const channel of channels) {
    for (let i = 0; i < channel.length; i++) channel[i] *= gain;
  }
}

/**
 * Keep every sample inside -1..1. Levels below the knee pass untouched; above
 * it they are bent smoothly towards the limit, which sounds far better than
 * the hard clipping an encoder would otherwise apply to an over-loud mix.
 */
export function softLimit(channels: readonly Samples[], knee = 0.8): void {
  const room = 1 - knee;
  for (const channel of channels) {
    for (let i = 0; i < channel.length; i++) {
      const value = channel[i];
      const size = Math.abs(value);
      if (size <= knee) continue;
      const bent = knee + room * Math.tanh((size - knee) / room);
      channel[i] = value < 0 ? -bent : bent;
    }
  }
}

/**
 * Fade the first and last few milliseconds. A sticker's sound restarts with
 * every loop, and audio that begins or ends mid-wave makes an audible click.
 */
export function fadeEdges(channels: readonly Samples[], sampleRate: number, seconds = 0.006): void {
  for (const channel of channels) {
    const count = Math.min(Math.floor(seconds * sampleRate), Math.floor(channel.length / 2));
    for (let i = 0; i < count; i++) {
      const factor = i / count;
      channel[i] *= factor;
      channel[channel.length - 1 - i] *= factor;
    }
  }
}
