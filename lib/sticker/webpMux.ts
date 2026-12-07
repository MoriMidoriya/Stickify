/**
 * Minimal WebP container writer.
 *
 * libwebp (running as WASM) only gives us single still images. This module
 * stitches those stills into one animated WebP by wrapping each image's
 * bitstream in an ANMF frame chunk, per the WebP container specification:
 * https://developers.google.com/speed/webp/docs/riff_container
 *
 *   RIFF <size> WEBP
 *     VP8X  canvas size + feature flags
 *     ANIM  background colour + loop count
 *     ANMF  frame 1: offset, size, duration, blend/dispose flags + image data
 *     ANMF  frame 2 ...
 */

export interface AnimationFrame {
  /** A complete single-image WebP file covering exactly this frame's rectangle. */
  webp: Uint8Array;
  /** Offset on the canvas. The format stores offsets halved, so both must be even. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** How long the frame stays on screen, in milliseconds. */
  duration: number;
}

const VP8X_FLAG_ANIMATION = 0x02;
const VP8X_FLAG_ALPHA = 0x10;

/** ANMF flag bits: 0x02 = do not blend (overwrite), 0x01 = dispose to background. */
const ANMF_NO_BLEND = 0x02;

const MAX_FRAME_DURATION = 0xffffff;

function fourCC(data: Uint8Array, offset: number): string {
  return String.fromCharCode(data[offset], data[offset + 1], data[offset + 2], data[offset + 3]);
}

function readU32(data: Uint8Array, offset: number): number {
  return (
    (data[offset] | (data[offset + 1] << 8) | (data[offset + 2] << 16) | (data[offset + 3] << 24)) >>> 0
  );
}

interface StillImage {
  /** The ALPH (optional) and VP8 / VP8L chunks, headers and padding included. */
  chunks: Uint8Array[];
  byteLength: number;
  hasAlpha: boolean;
}

/** Pull the image bitstream chunks out of a still WebP file. */
function parseStill(webp: Uint8Array): StillImage {
  if (webp.length < 20 || fourCC(webp, 0) !== "RIFF" || fourCC(webp, 8) !== "WEBP") {
    throw new Error("Encoder returned data that is not a WebP file");
  }

  const chunks: Uint8Array[] = [];
  let byteLength = 0;
  let hasAlpha = false;
  let hasImage = false;
  let offset = 12;

  while (offset + 8 <= webp.length) {
    const id = fourCC(webp, offset);
    const size = readU32(webp, offset + 4);
    const padded = size + (size & 1);
    const end = Math.min(offset + 8 + padded, webp.length);

    if (id === "VP8X") {
      if (webp[offset + 8] & VP8X_FLAG_ALPHA) hasAlpha = true;
    } else if (id === "ALPH" || id === "VP8 " || id === "VP8L") {
      if (id === "ALPH") hasAlpha = true;
      // VP8L header: signature byte, 14 bits width, 14 bits height, 1 bit "alpha is used".
      if (id === "VP8L" && size >= 5 && (webp[offset + 8 + 4] >> 4) & 1) hasAlpha = true;
      if (id !== "ALPH") hasImage = true;

      let chunk = webp.subarray(offset, end);
      // A final odd-sized chunk may be missing its pad byte; restore it.
      if (chunk.length < 8 + padded) {
        const fixed = new Uint8Array(8 + padded);
        fixed.set(chunk);
        chunk = fixed;
      }
      chunks.push(chunk);
      byteLength += chunk.length;
    }
    offset += 8 + padded;
  }

  if (!hasImage) throw new Error("Encoder returned a WebP file without image data");
  return { chunks, byteLength, hasAlpha };
}

function writeFourCC(out: Uint8Array, offset: number, id: string): void {
  for (let i = 0; i < 4; i++) out[offset + i] = id.charCodeAt(i);
}

function writeU24(out: Uint8Array, offset: number, value: number): void {
  out[offset] = value & 0xff;
  out[offset + 1] = (value >> 8) & 0xff;
  out[offset + 2] = (value >> 16) & 0xff;
}

function writeU32(out: Uint8Array, offset: number, value: number): void {
  out[offset] = value & 0xff;
  out[offset + 1] = (value >>> 8) & 0xff;
  out[offset + 2] = (value >>> 16) & 0xff;
  out[offset + 3] = (value >>> 24) & 0xff;
}

/**
 * Build an animated WebP that loops forever.
 *
 * Every frame overwrites its rectangle (no blending, no disposal), so the
 * canvas after frame N is simply "previous canvas with this rectangle
 * replaced". Callers produce frames on exactly that model.
 */
export function muxAnimatedWebP(
  frames: AnimationFrame[],
  canvasWidth: number,
  canvasHeight: number,
): Uint8Array {
  if (frames.length === 0) throw new Error("Cannot build an animation without frames");

  const stills = frames.map((frame, index) => {
    if (frame.x & 1 || frame.y & 1) {
      throw new Error(`Frame ${index} has an odd offset (${frame.x}, ${frame.y})`);
    }
    if (
      frame.width < 1 ||
      frame.height < 1 ||
      frame.x + frame.width > canvasWidth ||
      frame.y + frame.height > canvasHeight
    ) {
      throw new Error(`Frame ${index} does not fit on the canvas`);
    }
    return parseStill(frame.webp);
  });

  const hasAlpha = stills.some((still) => still.hasAlpha);

  // RIFF header (12) + VP8X chunk (8 + 10) + ANIM chunk (8 + 6)
  let total = 12 + 18 + 14;
  for (const still of stills) total += 8 + 16 + still.byteLength;

  const out = new Uint8Array(total);
  let offset = 0;

  writeFourCC(out, 0, "RIFF");
  writeU32(out, 4, total - 8);
  writeFourCC(out, 8, "WEBP");
  offset = 12;

  writeFourCC(out, offset, "VP8X");
  writeU32(out, offset + 4, 10);
  out[offset + 8] = VP8X_FLAG_ANIMATION | (hasAlpha ? VP8X_FLAG_ALPHA : 0);
  // bytes 9..11 are reserved (zero)
  writeU24(out, offset + 12, canvasWidth - 1);
  writeU24(out, offset + 15, canvasHeight - 1);
  offset += 18;

  writeFourCC(out, offset, "ANIM");
  writeU32(out, offset + 4, 6);
  // background colour (4 bytes) stays transparent black; loop count 0 = forever
  offset += 14;

  frames.forEach((frame, index) => {
    const still = stills[index];
    const duration = Math.max(1, Math.min(MAX_FRAME_DURATION, Math.round(frame.duration)));

    writeFourCC(out, offset, "ANMF");
    writeU32(out, offset + 4, 16 + still.byteLength);
    writeU24(out, offset + 8, frame.x >> 1);
    writeU24(out, offset + 11, frame.y >> 1);
    writeU24(out, offset + 14, frame.width - 1);
    writeU24(out, offset + 17, frame.height - 1);
    writeU24(out, offset + 20, duration);
    out[offset + 23] = ANMF_NO_BLEND;
    offset += 24;

    for (const chunk of still.chunks) {
      out.set(chunk, offset);
      offset += chunk.length;
    }
  });

  return out;
}

/** Bytes the container adds on top of the encoded frames (used for size estimates). */
export function containerOverhead(frameCount: number): number {
  return 12 + 18 + 14 + frameCount * 24;
}

/**
 * Wrap a still 512x512 WebP as a two-frame animation that never visibly moves.
 *
 * WhatsApp refuses packs that mix still and animated stickers. Presenting a
 * still as an animation (the same picture twice) lets it sit in an animated
 * pack; the result must still fit the 500 KB animated limit, which two copies
 * of a still under 100 KB always do.
 */
export function stillToAnimatedWebP(still: Uint8Array, size: number): Uint8Array {
  const frame = { webp: still, x: 0, y: 0, width: size, height: size, duration: 1000 };
  return muxAnimatedWebP([frame, frame], size, size);
}
