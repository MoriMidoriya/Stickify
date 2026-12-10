/**
 * What the converter gives up when a clip can't fit WhatsApp's size limit the
 * usual way, and in which order.
 *
 * A sticker is always 512x512 and every frame of an animated WebP is stored
 * in full, so only two things make the file smaller: compressing each frame
 * harder, and keeping fewer frames. Drawing the picture at a lower resolution
 * and scaling it back up, or blurring it before it is compressed, was measured
 * on real clips too: at the same file size both look worse.
 *
 * Frames are compressed harder first. Below LOWEST_USUAL_QUALITY the picture
 * falls apart, and fewer but cleaner frames look better, so from there on it
 * is the frame rate that goes down.
 */

/** The lowest lossy quality (0-100) to use while the frame rate can still be lowered. */
export const LOWEST_USUAL_QUALITY = 5;

/** Frame rates below the lowest one that can be picked in the editor. */
const SHRUNK_FPS = [8, 6, 5, 4] as const;

/** The frame rates to try for a clip that has to be shrunk, highest first. */
export function shrunkFrameRates(lowestFps: number): number[] {
  return [lowestFps, ...SHRUNK_FPS.filter((fps) => fps < lowestFps)];
}

/** The size of a sticker at the lowest usual quality, at a known frame rate. */
export interface SizeAnchor {
  bytes: number;
  /** Frames per second the size was measured at. */
  fps: number;
}

/** The size to expect at another frame rate: fewer frames, proportionally fewer bytes. */
export function expectedBytes(anchor: SizeAnchor, fps: number): number {
  return anchor.fps > 0 ? anchor.bytes * Math.min(1, fps / anchor.fps) : anchor.bytes;
}

/**
 * The first frame rate from `from` on that is expected to fit `budget`, as an
 * index into `rates`. The last one is always worth trying, because it may go
 * below the usual quality. Returns -1 when there is nothing left to try.
 */
export function nextFrameRate(
  rates: readonly number[],
  from: number,
  anchor: SizeAnchor,
  budget: number,
): number {
  for (let index = Math.max(0, from); index < rates.length; index++) {
    if (index === rates.length - 1 || expectedBytes(anchor, rates[index]) <= budget) return index;
  }
  return -1;
}
