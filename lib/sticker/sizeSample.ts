/**
 * Sizing a whole animation from a handful of its frames, so the converter can
 * try settings without encoding every frame each time.
 */

export interface FrameSize {
  width: number;
  height: number;
}

export interface SizeSample {
  /** Positions of the frames to encode: spread evenly, first and last included. */
  indexes: number[];
  /** How many times their own size the sampled frames after the first stand for. */
  scale: number;
}

/** Pick up to `sampleCount` frames and work out what they stand for. */
export function planSizeSample(frames: readonly FrameSize[], sampleCount: number): SizeSample {
  // At least two, so that a clip is never sized from its first frame alone.
  const count = Math.min(Math.max(2, sampleCount), frames.length);
  const picked = new Set<number>();
  for (let i = 0; i < count; i++) {
    picked.add(count === 1 ? 0 : Math.round((i * (frames.length - 1)) / (count - 1)));
  }
  const indexes = [...picked];

  // Frames differ in size, so scale by pixel area rather than frame count. The
  // first frame is left out of that: it covers the whole canvas, empty margins
  // included, while the others hold only what changed. Scaled together with
  // them, a picture that doesn't fill the sticker would be sized too small.
  const area = (index: number) => frames[index].width * frames[index].height;
  let restArea = 0;
  for (let index = 1; index < frames.length; index++) restArea += area(index);
  const sampledArea = indexes.reduce((sum, index) => sum + (index === 0 ? 0 : area(index)), 0);

  return { indexes, scale: sampledArea > 0 ? restArea / sampledArea : 0 };
}

/** The size of all frames together, from the encoded sizes of the sampled ones. */
export function sizeFromSample(sample: SizeSample, sizeOf: (index: number) => number): number {
  let first = 0;
  let rest = 0;
  for (const index of sample.indexes) {
    if (index === 0) first = sizeOf(index);
    else rest += sizeOf(index);
  }
  return first + rest * sample.scale;
}
