/**
 * Small separable blur used to trade fine detail for file size.
 *
 * Level 1 uses the 3-tap binomial kernel [1 2 1], level 2 the 5-tap kernel
 * [1 4 6 4 1]. Colour is blurred in premultiplied form when the image has
 * transparency, so transparent pixels never bleed dark fringes into edges.
 */

const KERNELS: Record<1 | 2, number[]> = {
  1: [1, 2, 1],
  2: [1, 4, 6, 4, 1],
};

export function soften(
  source: Uint8ClampedArray,
  width: number,
  height: number,
  level: 1 | 2,
): Uint8ClampedArray {
  const kernel = KERNELS[level];
  const radius = (kernel.length - 1) >> 1;
  const weight = kernel.reduce((sum, value) => sum + value, 0);
  const pixels = width * height;
  const length = pixels * 4;

  let opaque = true;
  for (let i = 3; i < length; i += 4) {
    if (source[i] !== 255) {
      opaque = false;
      break;
    }
  }

  // Premultiply colour by alpha when there is transparency.
  let input: Uint8ClampedArray = source;
  if (!opaque) {
    input = new Uint8ClampedArray(length);
    for (let i = 0; i < length; i += 4) {
      const alpha = source[i + 3];
      input[i] = (source[i] * alpha + 127) / 255;
      input[i + 1] = (source[i + 1] * alpha + 127) / 255;
      input[i + 2] = (source[i + 2] * alpha + 127) / 255;
      input[i + 3] = alpha;
    }
  }

  const channels = opaque ? 3 : 4;
  const lastX = width - 1;
  const lastY = height - 1;

  // Horizontal pass keeps full precision in 16 bits (max 255 * 16).
  const horizontal = new Uint16Array(length);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const out = (row + x) * 4;
      for (let c = 0; c < channels; c++) {
        let sum = 0;
        for (let k = 0; k < kernel.length; k++) {
          let sx = x + k - radius;
          if (sx < 0) sx = 0;
          else if (sx > lastX) sx = lastX;
          sum += kernel[k] * input[(row + sx) * 4 + c];
        }
        horizontal[out + c] = sum;
      }
    }
  }

  const result = new Uint8ClampedArray(length);
  const divisor = weight * weight;
  const half = divisor >> 1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const out = (y * width + x) * 4;
      for (let c = 0; c < channels; c++) {
        let sum = 0;
        for (let k = 0; k < kernel.length; k++) {
          let sy = y + k - radius;
          if (sy < 0) sy = 0;
          else if (sy > lastY) sy = lastY;
          sum += kernel[k] * horizontal[(sy * width + x) * 4 + c];
        }
        result[out + c] = (sum + half) / divisor;
      }
      if (opaque) result[out + 3] = 255;
    }
  }

  if (!opaque) {
    for (let i = 0; i < length; i += 4) {
      const alpha = result[i + 3];
      if (alpha === 0) {
        result[i] = result[i + 1] = result[i + 2] = 0;
      } else if (alpha < 255) {
        result[i] = (result[i] * 255) / alpha;
        result[i + 1] = (result[i + 1] * 255) / alpha;
        result[i + 2] = (result[i + 2] * 255) / alpha;
      }
    }
  }

  return result;
}
