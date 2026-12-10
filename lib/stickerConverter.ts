/**
 * Sticker conversion pipeline (runs entirely in the browser).
 *
 *   media file ──▶ frames at the chosen FPS ──▶ 512x512 canvas (fit/crop, text)
 *              ──▶ only the changed rectangle of each frame
 *              ──▶ libwebp (WASM, in worker threads)
 *              ──▶ animated WebP container, guaranteed under WhatsApp's limit
 *
 * The size guardrail is a search, not a blind retry loop: a handful of sample
 * frames are encoded at different settings to find the best quality that fits,
 * then the whole clip is encoded once. If the clip can't fit at a decent
 * quality, the frame rate is lowered to the lowest one the editor offers. A
 * clip that is still too big is shrunk rather than refused: compressed harder
 * and, if that isn't enough, given fewer frames (see lib/sticker/shrink.ts).
 */

import { RetryableDecodeError, type LoadedMedia } from "@/lib/media/loadMedia";
import { getEncoderPool, type EncoderPool } from "@/lib/sticker/encoderPool";
import type { EncodeSettings } from "@/lib/sticker/encoderProtocol";
import { cropRgba, diffRect } from "@/lib/sticker/frameDiff";
import { STICKER_SIZE, StickerRenderer, type StickerStyle } from "@/lib/sticker/render";
import {
  LOWEST_USUAL_QUALITY,
  nextFrameRate,
  shrunkFrameRates,
  type SizeAnchor,
} from "@/lib/sticker/shrink";
import { planSizeSample, sizeFromSample, type SizeSample } from "@/lib/sticker/sizeSample";
import { containerOverhead, muxAnimatedWebP, type AnimationFrame } from "@/lib/sticker/webpMux";

/* WhatsApp's published sticker limits. */
export const ANIMATED_LIMIT_BYTES = 500_000;
export const STATIC_LIMIT_BYTES = 100_000;
/** Stay a little under the limit so a rounding difference can never reject a sticker. */
const TARGET_RATIO = 0.99;

export const MAX_STICKER_SECONDS = 10;
export const DEFAULT_STICKER_SECONDS = 6;
export const FPS_OPTIONS = [10, 12, 15] as const;
export type FpsOption = (typeof FPS_OPTIONS)[number];
export const TRAY_ICON_SIZE = 96;

/** libwebp effort. 4 is its default and the best speed/size balance in WASM. */
const LOSSY_METHOD = 4;
const SAMPLE_FRAMES = 12;
const LOSSLESS_SAMPLE_FRAMES = 6;
/** Shortest time a frame may stay on screen. WhatsApp's minimum is 8ms. */
const MIN_FRAME_MS = 20;

export interface ConvertRequest {
  media: LoadedMedia;
  style: StickerStyle;
  /** Trim range in seconds (ignored for still images). */
  start: number;
  end: number;
  /** Highest frame rate to use; lowered automatically if the sticker won't fit. */
  fps: number;
  signal?: AbortSignal;
  onProgress?: (progress: ConvertProgress) => void;
}

export interface ConvertProgress {
  /** 0..1 across the whole conversion. */
  fraction: number;
  message: string;
}

export interface StickerResult {
  blob: Blob;
  size: number;
  /** The WhatsApp limit that applies to this sticker, in bytes. */
  limit: number;
  animated: boolean;
  frameCount: number;
  durationMs: number;
  /** Average frames per second actually in the file. */
  fps: number;
  lossless: boolean;
  /** Lossy quality 0-100 (null when lossless). */
  quality: number | null;
  softness: 0 | 1 | 2;
  /** 96x96 PNG of the first frame, used as a pack tray icon. */
  trayIcon: Blob;
  /** Things the converter changed to make the sticker fit, for the UI. */
  notes: string[];
}

/** The clip can't be squeezed under the limit even when shrunk; the user needs to shorten it. */
export class StickerTooLargeError extends Error {
  constructor(readonly limit: number) {
    super("This clip is too long or detailed to fit in a WhatsApp sticker.");
    this.name = "StickerTooLargeError";
  }
}

interface PlannedFrame {
  /** Its position among the frames, and the name the encoder workers know it by. */
  id: number;
  x: number;
  y: number;
  width: number;
  height: number;
  timeMs: number;
  duration: number;
}

interface Extraction {
  frames: PlannedFrame[];
  durationMs: number;
  trayCanvas: HTMLCanvasElement;
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new DOMException("Conversion cancelled", "AbortError");
}

/** Frames per second actually in an extraction (a frame that repeats the one before doesn't count). */
function frameRate(extraction: Extraction): number {
  return extraction.durationMs > 0 ? extraction.frames.length / (extraction.durationMs / 1000) : 0;
}

/** Render the requested range to 512x512 frames and hand the changed regions to the encoder. */
async function extractFrames(
  request: ConvertRequest,
  fps: number,
  pool: EncoderPool,
  onFraction: (fraction: number) => void,
): Promise<Extraction> {
  const { media, style, signal } = request;
  const isStill = media.kind === "still";
  const start = isStill ? 0 : request.start;
  const end = isStill ? 0 : request.end;
  const rangeMs = Math.max(0, Math.round((end - start) * 1000));
  const abortSignal = signal ?? new AbortController().signal;

  for (let attempt = 0; ; attempt++) {
    const renderer = new StickerRenderer(undefined, true);
    const frames: PlannedFrame[] = [];
    let previous: Uint8ClampedArray | null = null;
    let trayCanvas: HTMLCanvasElement | null = null;
    pool.clear();

    try {
      for await (const frame of media.frames(start, end, fps, abortSignal)) {
        try {
          renderer.render(frame.draw, frame.width, frame.height, style);
        } finally {
          frame.release();
        }
        throwIfAborted(signal);

        const pixels = renderer.readPixels();
        const timeMs = Math.round(frame.time * 1000);

        if (!previous) {
          trayCanvas = document.createElement("canvas");
          trayCanvas.width = TRAY_ICON_SIZE;
          trayCanvas.height = TRAY_ICON_SIZE;
          const trayCtx = trayCanvas.getContext("2d");
          if (trayCtx) {
            trayCtx.imageSmoothingQuality = "high";
            trayCtx.drawImage(renderer.canvas, 0, 0, TRAY_ICON_SIZE, TRAY_ICON_SIZE);
          }
          // The first frame always covers the whole canvas.
          frames.push({ id: 0, x: 0, y: 0, width: STICKER_SIZE, height: STICKER_SIZE, timeMs: 0, duration: 0 });
          pool.store(0, pixels.slice(), STICKER_SIZE, STICKER_SIZE);
        } else {
          const rect = diffRect(previous, pixels, STICKER_SIZE, STICKER_SIZE);
          // An identical frame costs nothing: the previous one simply stays up longer.
          if (rect) {
            const id = frames.length;
            frames.push({ id, ...rect, timeMs, duration: 0 });
            pool.store(id, cropRgba(pixels, STICKER_SIZE, rect), rect.width, rect.height);
          }
        }
        previous = pixels;
        onFraction(rangeMs > 0 ? Math.min(1, timeMs / rangeMs) : 1);
      }
    } catch (error) {
      // The fast decoder failed on this file; the source has switched itself
      // to its fallback, so run the extraction again.
      if (error instanceof RetryableDecodeError && attempt === 0) continue;
      throw error;
    }

    throwIfAborted(signal);
    if (frames.length === 0 || !trayCanvas) {
      throw new Error("No frames could be read from this file.");
    }

    let durationMs = 0;
    frames.forEach((frame, index) => {
      const nextTime = index + 1 < frames.length ? frames[index + 1].timeMs : rangeMs;
      frame.duration = Math.max(MIN_FRAME_MS, nextTime - frame.timeMs);
      durationMs += frame.duration;
    });

    // WhatsApp rejects anything over 10 seconds. The minimum frame time above can
    // nudge a full-length trim past that, so take the excess back from the end.
    let excess = durationMs - MAX_STICKER_SECONDS * 1000;
    for (let index = frames.length - 1; index >= 0 && excess > 0; index--) {
      const cut = Math.min(excess, frames[index].duration - MIN_FRAME_MS);
      if (cut > 0) {
        frames[index].duration -= cut;
        durationMs -= cut;
        excess -= cut;
      }
    }

    return { frames, durationMs, trayCanvas };
  }
}

/** Estimates the size of the full animation from a handful of sample frames. */
class SizeEstimator {
  private readonly sample: SizeSample;
  private readonly overhead: number;

  constructor(
    private readonly pool: EncoderPool,
    frames: PlannedFrame[],
    sampleCount: number,
    private readonly signal: AbortSignal | undefined,
  ) {
    // A frame's id is its position in the list, so the sample can be asked for by position.
    this.sample = planSizeSample(frames, sampleCount);
    this.overhead = containerOverhead(frames.length);
  }

  async estimate(settings: EncodeSettings): Promise<number> {
    throwIfAborted(this.signal);
    const encoded = await this.pool.encode(this.sample.indexes, settings, false);
    return sizeFromSample(this.sample, (id) => encoded.get(id)?.size ?? 0) + this.overhead;
  }
}

/**
 * Highest quality in [min, max] whose estimated size fits `target`, found by
 * binary search. Returns null (plus the estimate at `min`) if nothing fits.
 */
async function bestQuality(
  estimate: (quality: number) => Promise<number>,
  min: number,
  max: number,
  target: number,
): Promise<{ quality: number | null; floorEstimate: number }> {
  const floorEstimate = await estimate(min);
  if (floorEstimate > target) return { quality: null, floorEstimate };
  if (max <= min || (await estimate(max)) <= target) return { quality: max, floorEstimate };

  let low = min;
  let high = max;
  // Down to a single step: near the bottom of the scale each one is several percent of the file.
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if ((await estimate(middle)) <= target) low = middle;
    else high = middle;
  }
  return { quality: low, floorEstimate };
}

async function encodeAnimation(
  pool: EncoderPool,
  frames: PlannedFrame[],
  settings: EncodeSettings,
  signal: AbortSignal | undefined,
  onFraction: (fraction: number) => void,
): Promise<Uint8Array> {
  throwIfAborted(signal);
  let done = 0;
  const encoded = await pool.encode(
    frames.map((frame) => frame.id),
    settings,
    true,
    () => onFraction(++done / frames.length),
  );
  throwIfAborted(signal);

  const animation: AnimationFrame[] = frames.map((frame) => {
    const bytes = encoded.get(frame.id)?.bytes;
    if (!bytes) throw new Error("The encoder returned an incomplete result.");
    return {
      webp: bytes,
      x: frame.x,
      y: frame.y,
      width: frame.width,
      height: frame.height,
      duration: frame.duration,
    };
  });
  return muxAnimatedWebP(animation, STICKER_SIZE, STICKER_SIZE);
}

interface Encoded {
  bytes: Uint8Array;
  lossless: boolean;
  quality: number | null;
  softness: 0 | 1 | 2;
}

interface LossyTier {
  softness: 0 | 1 | 2;
  minQuality: number;
  maxQuality: number;
  /** How far below `minQuality` the clip may go when it turns out bigger than estimated. */
  slack: number;
}

/** In order of preference: sharp first, then slightly softer. */
const STANDARD_TIERS: LossyTier[] = [
  { softness: 0, minQuality: 50, maxQuality: 90, slack: 6 },
  { softness: 1, minQuality: 40, maxQuality: 80, slack: 6 },
];
/** For a clip that doesn't fit that way: kept sharp, compressed as hard as still looks acceptable. */
const SHRUNK_TIER: LossyTier = {
  softness: 0,
  minQuality: LOWEST_USUAL_QUALITY,
  maxQuality: 90,
  slack: 2,
};
/** Only at the lowest frame rate, when there is nothing else left to give up. */
const LAST_RESORT_TIER: LossyTier = {
  softness: 0,
  minQuality: 0,
  maxQuality: LOWEST_USUAL_QUALITY - 1,
  slack: 0,
};

/** Try exact (then near-exact) lossless. Great for flat-colour GIFs and logos. */
async function tryLossless(
  pool: EncoderPool,
  extraction: Extraction,
  target: number,
  signal: AbortSignal | undefined,
  onFraction: (fraction: number) => void,
): Promise<Encoded | null> {
  const { frames } = extraction;
  const exact: EncodeSettings = { lossless: true, quality: 50, method: 3 };

  // One frame is enough to rule out photographic content cheaply.
  const first = (await pool.encode([0], exact, false)).get(0)?.size ?? Infinity;
  if (first > target * 0.6) return null;

  const estimator = new SizeEstimator(pool, frames, LOSSLESS_SAMPLE_FRAMES, signal);
  const exactEstimate = await estimator.estimate(exact);

  const candidates: EncodeSettings[] = [];
  if (exactEstimate <= target * 0.97) candidates.push(exact);
  if (exactEstimate <= target * 1.8) candidates.push({ ...exact, nearLossless: 60 });

  for (const settings of candidates) {
    if (settings !== exact && (await estimator.estimate(settings)) > target * 0.97) continue;
    const bytes = await encodeAnimation(pool, frames, settings, signal, onFraction);
    if (bytes.length <= target) return { bytes, lossless: true, quality: null, softness: 0 };
  }
  return null;
}

/** Find and apply the best lossy settings among `tiers`. */
async function tryLossy(
  pool: EncoderPool,
  extraction: Extraction,
  tiers: LossyTier[],
  target: number,
  signal: AbortSignal | undefined,
  onTuning: () => void,
  onFraction: (fraction: number) => void,
): Promise<{ encoded: Encoded | null; floorEstimate: number }> {
  const { frames } = extraction;
  const estimator = new SizeEstimator(pool, frames, SAMPLE_FRAMES, signal);
  let floorEstimate = Infinity;

  for (const tier of tiers) {
    onTuning();
    const settingsFor = (quality: number): EncodeSettings => ({
      lossless: false,
      quality,
      method: LOSSY_METHOD,
      softness: tier.softness,
    });

    // Aim slightly under the target: estimates come from a sample of frames.
    const found = await bestQuality(
      (quality) => estimator.estimate(settingsFor(quality)),
      tier.minQuality,
      tier.maxQuality,
      target * 0.97,
    );
    floorEstimate = found.floorEstimate;
    if (found.quality === null) continue;

    // Encode everything; if the estimate was optimistic, step down and retry.
    let quality = found.quality;
    const lowest = Math.max(0, tier.minQuality - tier.slack);
    for (let attempt = 0; attempt < 5 && quality >= lowest; attempt++) {
      const bytes = await encodeAnimation(pool, frames, settingsFor(quality), signal, onFraction);
      if (bytes.length <= target) {
        return {
          encoded: { bytes, lossless: false, quality, softness: tier.softness },
          floorEstimate,
        };
      }
      const overshoot = target / bytes.length;
      quality = Math.min(quality - 2, Math.floor(quality * Math.pow(overshoot, 1.4)));
    }
  }
  return { encoded: null, floorEstimate };
}

/** A single frame becomes a static sticker, which has its own (smaller) limit. */
async function encodeStatic(
  pool: EncoderPool,
  target: number,
  signal: AbortSignal | undefined,
): Promise<Encoded> {
  const encodeOnce = async (settings: EncodeSettings) => {
    throwIfAborted(signal);
    const bytes = (await pool.encode([0], settings, true)).get(0)?.bytes;
    if (!bytes) throw new Error("The encoder returned an incomplete result.");
    return bytes;
  };

  const lossless = await encodeOnce({ lossless: true, quality: 70, method: 4 });
  if (lossless.length <= target) {
    return { bytes: lossless, lossless: true, quality: null, softness: 0 };
  }

  const lossy = (quality: number): EncodeSettings => ({
    lossless: false,
    quality,
    method: 6,
  });
  const sizeAt = async (quality: number) =>
    (await pool.encode([0], lossy(quality), false)).get(0)?.size ?? Infinity;

  const found = await bestQuality(sizeAt, 5, 95, target);
  if (found.quality === null) throw new StickerTooLargeError(STATIC_LIMIT_BYTES);
  return {
    bytes: await encodeOnce(lossy(found.quality)),
    lossless: false,
    quality: found.quality,
    softness: 0,
  };
}

function canvasToPng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("Couldn't create the tray icon."))),
      "image/png",
    );
  });
}

/**
 * Convert the given media into a WhatsApp-ready sticker.
 *
 * @throws StickerTooLargeError when no setting fits the size limit.
 * @throws DOMException (AbortError) when cancelled through `signal`.
 */
export async function convertToSticker(request: ConvertRequest): Promise<StickerResult> {
  const { media, signal } = request;
  const report = (fraction: number, message: string) =>
    request.onProgress?.({ fraction: Math.max(0, Math.min(1, fraction)), message });

  const pool = getEncoderPool();
  const notes: string[] = [];

  try {
    const requestedFps = media.kind === "still" ? 1 : request.fps;
    const fpsLadder = [requestedFps, ...FPS_OPTIONS.filter((fps) => fps < requestedFps).reverse()];

    const target = ANIMATED_LIMIT_BYTES * TARGET_RATIO;

    const onEncodeFraction = (fraction: number) => report(0.6 + fraction * 0.38, "Encoding sticker…");
    const onTuning = () => report(0.5, "Finding the best quality that fits…");
    const extract = (fps: number, label: string) => {
      report(0.02, `${label}…`);
      return extractFrames(request, fps, pool, (fraction) =>
        report(0.02 + fraction * 0.43, `${label}…`),
      );
    };
    // One frame (a still image, or a clip where nothing moves) is a static sticker.
    const encodeStill = () => {
      report(0.6, "Encoding sticker…");
      return encodeStatic(pool, STATIC_LIMIT_BYTES * TARGET_RATIO, signal);
    };

    let extraction: Extraction | null = null;
    let extractedFps = 0;
    let encoded: Encoded | null = null;
    let floorEstimate = Infinity;
    /** Frames per second the clip has at the frame rate that was asked for. */
    let fullRate = 0;
    let shrunk = false;

    /* The usual way: the chosen frame rate, then the lower ones the editor offers. */
    for (let level = 0; level < fpsLadder.length && !encoded; level++) {
      const fps = fpsLadder[level];

      if (extraction) {
        // Skip a frame rate that clearly still won't fit (size scales with frame count)...
        if (floorEstimate * (fps / extractedFps) > target * 1.15) continue;
        // ...and one that wouldn't drop any frames, which leaves nothing new to try.
        if (frameRate(extraction) <= fps + 0.5) continue;
      }
      extraction = await extract(
        fps,
        level === 0 ? "Reading frames" : `Still too big, retrying at ${fps} fps`,
      );
      extractedFps = fps;
      if (level === 0) fullRate = frameRate(extraction);

      if (extraction.frames.length === 1) {
        encoded = await encodeStill();
        break;
      }

      if (level === 0 && media.kind !== "video") {
        onTuning();
        encoded = await tryLossless(pool, extraction, target, signal, onEncodeFraction);
        if (encoded) break;
      }

      const attempt = await tryLossy(
        pool,
        extraction,
        STANDARD_TIERS,
        target,
        signal,
        onTuning,
        onEncodeFraction,
      );
      floorEstimate = attempt.floorEstimate;
      encoded = attempt.encoded;
    }

    /*
     * Still too big: shrink it instead of giving up. The frames are compressed
     * harder, at the highest frame rate that leaves them a usable quality; only
     * the lowest frame rate may go below that.
     */
    if (!encoded && extraction && extraction.frames.length > 1) {
      const onSqueezing = () => report(0.5, "Still too big, compressing harder…");
      onSqueezing();

      const rates = shrunkFrameRates(fpsLadder[fpsLadder.length - 1]);
      const budget = target * 0.97;
      // What the frames in hand need at the lowest usual quality tells which frame rate can fit.
      const needed = await new SizeEstimator(pool, extraction.frames, SAMPLE_FRAMES, signal).estimate({
        lossless: false,
        quality: SHRUNK_TIER.minQuality,
        method: LOSSY_METHOD,
        softness: SHRUNK_TIER.softness,
      });
      let anchor: SizeAnchor = { bytes: needed, fps: frameRate(extraction) };
      /** Whether the frames in hand have already been through SHRUNK_TIER. */
      let tried = false;

      for (
        let index = nextFrameRate(rates, 0, anchor, budget);
        index >= 0 && !encoded;
        index = nextFrameRate(rates, index + 1, anchor, budget)
      ) {
        const fps = rates[index];
        // As above: read the frames again only if that drops some of them.
        if (frameRate(extraction) > fps + 0.5) {
          extraction = await extract(fps, `Still too big, retrying at ${fps} fps`);
          tried = false;
          if (extraction.frames.length === 1) {
            encoded = await encodeStill();
            break;
          }
        }

        const tiers = [
          ...(tried ? [] : [SHRUNK_TIER]),
          ...(index === rates.length - 1 ? [LAST_RESORT_TIER] : []),
        ];
        if (tiers.length === 0) continue;
        const attempt = await tryLossy(
          pool,
          extraction,
          tiers,
          target,
          signal,
          onSqueezing,
          onEncodeFraction,
        );
        tried = true;
        encoded = attempt.encoded;
        shrunk = encoded !== null;
        anchor = { bytes: attempt.floorEstimate, fps: frameRate(extraction) };
      }
    }

    if (!encoded || !extraction) throw new StickerTooLargeError(ANIMATED_LIMIT_BYTES);

    const animated = extraction.frames.length > 1;
    // Judged by what is in the file: a 10 fps GIF made at "15 fps" has lost no frames.
    const slower = animated && frameRate(extraction) < fullRate - 0.5;
    const squeezed =
      shrunk && encoded.quality !== null && encoded.quality < STANDARD_TIERS[0].minQuality;
    if (slower && squeezed) {
      notes.push("Lowered the frame rate and compressed harder than usual to fit under the size limit");
    } else if (slower) {
      notes.push("Lowered the frame rate to fit under the size limit");
    } else if (squeezed) {
      notes.push("Compressed harder than usual to fit under the size limit");
    }
    if (encoded.softness === 1) notes.push("Softened slightly so it stays clean at this size");
    if (encoded.lossless) notes.push("Lossless: no quality lost");
    if (shrunk) notes.push("Trim the clip shorter or zoom the picture out for a sharper, smoother sticker");

    report(0.99, "Finishing…");
    const trayIcon = await canvasToPng(extraction.trayCanvas);
    const blob = new Blob([encoded.bytes as Uint8Array<ArrayBuffer>], { type: "image/webp" });

    report(1, "Done");
    return {
      blob,
      size: blob.size,
      limit: animated ? ANIMATED_LIMIT_BYTES : STATIC_LIMIT_BYTES,
      animated,
      frameCount: extraction.frames.length,
      durationMs: animated ? extraction.durationMs : 0,
      fps: animated ? frameRate(extraction) : 0,
      lossless: encoded.lossless,
      quality: encoded.quality,
      softness: encoded.softness,
      trayIcon,
      notes,
    };
  } finally {
    // Free the raw frames held by the workers.
    if (pool.isUsable) pool.clear();
  }
}
