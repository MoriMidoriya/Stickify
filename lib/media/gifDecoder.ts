/**
 * A compact GIF decoder with no DOM dependencies.
 *
 * Frames are indexed up front (cheap: no pixel data is touched) and decoded
 * lazily, one at a time, into a single RGBA buffer. That keeps memory flat no
 * matter how many frames a GIF has, which matters on phones.
 *
 * Rendering follows what browsers do rather than the letter of the spec:
 * the background is transparent, and delays under 20ms become 100ms.
 */

interface GifFrame {
  x: number;
  y: number;
  width: number;
  height: number;
  /** Milliseconds. */
  delay: number;
  /** 0/1 = leave in place, 2 = clear to transparent, 3 = restore previous. */
  disposal: number;
  /** Palette index that is transparent, or -1. */
  transparentIndex: number;
  interlaced: boolean;
  paletteOffset: number;
  paletteEntries: number;
  minCodeSize: number;
  /** Offset of the first LZW data sub-block. */
  dataOffset: number;
}

interface ParsedGif {
  width: number;
  height: number;
  frames: GifFrame[];
}

const MAX_GIF_DIMENSION = 4096;
const LZW_TABLE_SIZE = 4096;

function skipSubBlocks(data: Uint8Array, offset: number): number {
  while (offset < data.length) {
    const size = data[offset++];
    if (size === 0) break;
    offset += size;
  }
  return offset;
}

function parseGif(data: Uint8Array): ParsedGif {
  const signature = String.fromCharCode(...data.subarray(0, 6));
  if (signature !== "GIF89a" && signature !== "GIF87a") {
    throw new Error("Not a GIF file");
  }

  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const width = view.getUint16(6, true);
  const height = view.getUint16(8, true);
  if (!width || !height || width > MAX_GIF_DIMENSION || height > MAX_GIF_DIMENSION) {
    throw new Error("GIF has unsupported dimensions");
  }

  const screenFlags = data[10];
  let offset = 13;
  let globalPaletteOffset = -1;
  let globalPaletteEntries = 0;
  if (screenFlags & 0x80) {
    globalPaletteEntries = 1 << ((screenFlags & 0x07) + 1);
    globalPaletteOffset = offset;
    offset += globalPaletteEntries * 3;
  }

  const frames: GifFrame[] = [];
  // Graphic control state applies to the next image only.
  let delay = 100;
  let disposal = 0;
  let transparentIndex = -1;

  while (offset < data.length) {
    const block = data[offset++];

    if (block === 0x3b) break; // trailer

    if (block === 0x21) {
      const label = data[offset++];
      if (label === 0xf9 && data[offset] === 4 && offset + 5 < data.length) {
        const flags = data[offset + 1];
        const delayCs = view.getUint16(offset + 2, true);
        disposal = (flags >> 2) & 0x07;
        transparentIndex = flags & 0x01 ? data[offset + 4] : -1;
        delay = delayCs <= 1 ? 100 : delayCs * 10;
      }
      offset = skipSubBlocks(data, offset);
      continue;
    }

    if (block === 0x2c) {
      if (offset + 9 > data.length) break;
      const x = view.getUint16(offset, true);
      const y = view.getUint16(offset + 2, true);
      const frameWidth = view.getUint16(offset + 4, true);
      const frameHeight = view.getUint16(offset + 6, true);
      const flags = data[offset + 8];
      offset += 9;

      let paletteOffset = globalPaletteOffset;
      let paletteEntries = globalPaletteEntries;
      if (flags & 0x80) {
        paletteEntries = 1 << ((flags & 0x07) + 1);
        paletteOffset = offset;
        offset += paletteEntries * 3;
      }

      const minCodeSize = data[offset++];
      const dataOffset = offset;
      offset = skipSubBlocks(data, offset);

      // Palette indices are bytes, so a valid code size is at most 8.
      if (frameWidth > 0 && frameHeight > 0 && minCodeSize >= 1 && minCodeSize <= 8) {
        frames.push({
          x,
          y,
          width: frameWidth,
          height: frameHeight,
          delay,
          disposal,
          transparentIndex,
          interlaced: (flags & 0x40) !== 0,
          paletteOffset,
          paletteEntries: paletteOffset >= 0 ? paletteEntries : 0,
          minCodeSize,
          dataOffset,
        });
      }

      delay = 100;
      disposal = 0;
      transparentIndex = -1;
      continue;
    }

    // Unknown block: the stream is damaged. Keep what we have.
    break;
  }

  if (frames.length === 0) throw new Error("GIF contains no image frames");
  return { width, height, frames };
}

const lzwPrefix = new Uint16Array(LZW_TABLE_SIZE);
const lzwSuffix = new Uint8Array(LZW_TABLE_SIZE);
const lzwStack = new Uint8Array(LZW_TABLE_SIZE + 1);

/**
 * Decode one frame's LZW stream into palette indices. Reads straight from the
 * file's data sub-blocks; pixels missing from a truncated stream are left as 0.
 */
function decodeLzw(data: Uint8Array, offset: number, minCodeSize: number, out: Uint8Array): void {
  const pixelCount = out.length;
  const clearCode = 1 << minCodeSize;
  const endCode = clearCode + 1;
  let available = clearCode + 2;
  let oldCode = -1;
  let codeSize = minCodeSize + 1;
  let codeMask = (1 << codeSize) - 1;

  for (let code = 0; code < clearCode; code++) {
    lzwPrefix[code] = 0;
    lzwSuffix[code] = code;
  }

  let datum = 0;
  let bits = 0;
  let first = 0;
  let top = 0;
  let written = 0;
  let blockRemaining = 0;

  while (written < pixelCount) {
    if (top === 0) {
      if (bits < codeSize) {
        if (blockRemaining === 0) {
          if (offset >= data.length) break;
          blockRemaining = data[offset++];
          if (blockRemaining === 0) break;
        }
        if (offset >= data.length) break;
        datum += data[offset++] << bits;
        bits += 8;
        blockRemaining--;
        continue;
      }

      let code = datum & codeMask;
      datum >>= codeSize;
      bits -= codeSize;

      if (code > available || code === endCode) break;
      if (code === clearCode) {
        codeSize = minCodeSize + 1;
        codeMask = (1 << codeSize) - 1;
        available = clearCode + 2;
        oldCode = -1;
        continue;
      }
      if (oldCode === -1) {
        lzwStack[top++] = lzwSuffix[code];
        oldCode = code;
        first = code;
        continue;
      }

      const inCode = code;
      if (code === available) {
        lzwStack[top++] = first;
        code = oldCode;
      }
      while (code > clearCode) {
        lzwStack[top++] = lzwSuffix[code];
        code = lzwPrefix[code];
      }
      first = lzwSuffix[code];
      lzwStack[top++] = first;

      if (available < LZW_TABLE_SIZE) {
        lzwPrefix[available] = oldCode;
        lzwSuffix[available] = first;
        available++;
        if ((available & codeMask) === 0 && available < LZW_TABLE_SIZE) {
          codeSize++;
          codeMask += available;
        }
      }
      oldCode = inCode;
    }

    top--;
    out[written++] = lzwStack[top];
  }

  if (written < pixelCount) out.fill(0, written);
}

/** Row order of an interlaced GIF: start row and step of each of the four passes. */
const INTERLACE_PASSES: Array<[number, number]> = [
  [0, 8],
  [4, 8],
  [2, 4],
  [1, 2],
];

export class GifDecoder {
  readonly width: number;
  readonly height: number;
  readonly frameCount: number;
  /** Total running time in seconds. */
  readonly duration: number;
  /** Start time of each frame in seconds. */
  readonly frameStarts: Float64Array;
  /** The fully composited current frame as RGBA. Updated in place by seek(). */
  readonly rgba: Uint8ClampedArray<ArrayBuffer>;

  private readonly data: Uint8Array;
  private readonly frames: GifFrame[];
  private readonly pixels: Uint32Array;
  private readonly palette = new Uint32Array(256);
  private indices = new Uint8Array(0);
  private rowScratch = new Uint8Array(0);
  private saved: Uint32Array | null = null;
  private current = -1;

  constructor(bytes: ArrayBuffer | Uint8Array) {
    this.data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const parsed = parseGif(this.data);
    this.width = parsed.width;
    this.height = parsed.height;
    this.frames = parsed.frames;
    this.frameCount = parsed.frames.length;

    this.frameStarts = new Float64Array(this.frameCount);
    let elapsed = 0;
    this.frames.forEach((frame, index) => {
      this.frameStarts[index] = elapsed / 1000;
      elapsed += frame.delay;
    });
    this.duration = elapsed / 1000;

    this.rgba = new Uint8ClampedArray(this.width * this.height * 4);
    this.pixels = new Uint32Array(this.rgba.buffer);
  }

  /** How long a frame is shown, in seconds. */
  frameDuration(index: number): number {
    return this.frames[index].delay / 1000;
  }

  /** Index of the frame on screen at the given time (seconds). */
  frameIndexAt(time: number): number {
    let low = 0;
    let high = this.frameCount - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (this.frameStarts[mid] <= time) low = mid;
      else high = mid - 1;
    }
    return low;
  }

  /**
   * Composite up to the given frame into the RGBA buffer. Frames build on each
   * other, so seeking forward decodes the frames in between and seeking
   * backward starts over. Returns false when that frame was already current.
   */
  seek(index: number): boolean {
    const target = Math.max(0, Math.min(this.frameCount - 1, index));
    if (target === this.current) return false;
    if (target < this.current) {
      this.pixels.fill(0);
      this.current = -1;
    }
    while (this.current < target) {
      this.advance();
    }
    return true;
  }

  private advance(): void {
    const { width, height, pixels } = this;

    // Undo the frame that is leaving, as its disposal method asks.
    const leaving = this.current >= 0 ? this.frames[this.current] : null;
    if (leaving) {
      const x0 = Math.min(leaving.x, width);
      const y0 = Math.min(leaving.y, height);
      const x1 = Math.min(leaving.x + leaving.width, width);
      const y1 = Math.min(leaving.y + leaving.height, height);
      if (leaving.disposal === 2) {
        for (let y = y0; y < y1; y++) pixels.fill(0, y * width + x0, y * width + x1);
      } else if (leaving.disposal === 3 && this.saved) {
        for (let y = y0; y < y1; y++) {
          const start = y * width + x0;
          pixels.set(this.saved.subarray(start, y * width + x1), start);
        }
      }
    }

    this.current += 1;
    const frame = this.frames[this.current];
    const x0 = Math.min(frame.x, width);
    const y0 = Math.min(frame.y, height);
    const x1 = Math.min(frame.x + frame.width, width);
    const y1 = Math.min(frame.y + frame.height, height);

    // Remember what is underneath if this frame must later be undone.
    if (frame.disposal === 3) {
      this.saved ??= new Uint32Array(width * height);
      for (let y = y0; y < y1; y++) {
        const start = y * width + x0;
        this.saved.set(pixels.subarray(start, y * width + x1), start);
      }
    }

    const area = frame.width * frame.height;
    if (this.indices.length < area) this.indices = new Uint8Array(area);
    const indices = this.indices.subarray(0, area);
    decodeLzw(this.data, frame.dataOffset, frame.minCodeSize, indices);

    if (frame.interlaced) {
      if (this.rowScratch.length < area) this.rowScratch = new Uint8Array(area);
      const ordered = this.rowScratch.subarray(0, area);
      let sourceRow = 0;
      for (const [startRow, step] of INTERLACE_PASSES) {
        for (let row = startRow; row < frame.height; row += step) {
          ordered.set(
            indices.subarray(sourceRow * frame.width, (sourceRow + 1) * frame.width),
            row * frame.width,
          );
          sourceRow++;
        }
      }
      indices.set(ordered);
    }

    // Build this frame's palette as packed little-endian RGBA.
    const palette = this.palette;
    const data = this.data;
    const entries = Math.min(frame.paletteEntries, 256);
    for (let i = 0; i < entries; i++) {
      const p = frame.paletteOffset + i * 3;
      palette[i] = (0xff000000 | (data[p + 2] << 16) | (data[p + 1] << 8) | data[p]) >>> 0;
    }
    palette.fill(0xff000000, entries);

    const transparent = frame.transparentIndex;
    const visibleWidth = x1 - x0;
    for (let y = y0; y < y1; y++) {
      let src = (y - frame.y) * frame.width + (x0 - frame.x);
      let dst = y * width + x0;
      for (let i = 0; i < visibleWidth; i++, src++, dst++) {
        const colour = indices[src];
        if (colour !== transparent) pixels[dst] = palette[colour];
      }
    }
  }
}
