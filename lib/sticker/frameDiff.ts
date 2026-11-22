/**
 * Frame-to-frame differencing for the animation encoder.
 *
 * An animated WebP frame may cover just a sub-rectangle of the canvas, so
 * instead of re-encoding all 512x512 pixels every frame we only encode the
 * bounding box of what actually changed. Padded stickers, reaction GIFs with a
 * static background, and held frames all shrink a lot this way.
 */

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Bounding box of the pixels that differ between two RGBA buffers of the same
 * size, or null when they are identical. The origin is snapped down to even
 * coordinates because WebP stores frame offsets in units of two pixels.
 */
export function diffRect(
  previous: Uint8ClampedArray,
  next: Uint8ClampedArray,
  width: number,
  height: number,
): Rect | null {
  const a = new Uint32Array(previous.buffer, previous.byteOffset, width * height);
  const b = new Uint32Array(next.buffer, next.byteOffset, width * height);

  let top = -1;
  for (let i = 0, n = width * height; i < n; i++) {
    if (a[i] !== b[i]) {
      top = (i / width) | 0;
      break;
    }
  }
  if (top < 0) return null;

  let bottom = top;
  for (let i = width * height - 1, stop = (top + 1) * width; i >= stop; i--) {
    if (a[i] !== b[i]) {
      bottom = (i / width) | 0;
      break;
    }
  }

  let left = width;
  let right = -1;
  for (let y = top; y <= bottom; y++) {
    const row = y * width;
    for (let x = 0; x < left; x++) {
      if (a[row + x] !== b[row + x]) {
        left = x;
        break;
      }
    }
    for (let x = width - 1; x > right; x--) {
      if (a[row + x] !== b[row + x]) {
        right = x;
        break;
      }
    }
  }

  const x = left & ~1;
  const y = top & ~1;
  return { x, y, width: right - x + 1, height: bottom - y + 1 };
}

/** Copy a rectangle out of an RGBA buffer into a new, tightly packed buffer. */
export function cropRgba(
  source: Uint8ClampedArray,
  sourceWidth: number,
  rect: Rect,
): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(rect.width * rect.height * 4);
  const rowBytes = rect.width * 4;
  for (let row = 0; row < rect.height; row++) {
    const start = ((rect.y + row) * sourceWidth + rect.x) * 4;
    out.set(source.subarray(start, start + rowBytes), row * rowBytes);
  }
  return out;
}
