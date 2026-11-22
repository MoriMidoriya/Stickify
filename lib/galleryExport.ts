/**
 * "Phone gallery" export.
 *
 * WhatsApp's own sticker maker (sticker icon -> Create) turns a short video or
 * GIF from the phone's gallery into an animated sticker. This module renders
 * the same trim, framing and captions as the sticker into a plain MP4 or GIF
 * for that route (or a PNG for still images).
 *
 * Two deliberate differences from the .webp sticker:
 *  - No transparent padding. WhatsApp fits the clip into a sticker itself, so
 *    the file is just the artwork at its own aspect ratio.
 *  - No 500 KB limit. WhatsApp re-encodes whatever it is given; the clip is
 *    instead kept to the 5 seconds its sticker maker accepts.
 */

import { MediaError, RetryableDecodeError, type LoadedMedia } from "@/lib/media/loadMedia";
import { diffRect } from "@/lib/sticker/frameDiff";
import {
  STICKER_SIZE,
  StickerRenderer,
  computeLayout,
  type StickerStyle,
} from "@/lib/sticker/render";
import type { GifWorkerRequest, GifWorkerResponse } from "./gallery/gif.worker";

/** WhatsApp's sticker maker accepts clips of about 1 to 5 seconds. */
export const GALLERY_MAX_SECONDS = 5;
const GIF_MAX_FPS = 12;
/** GIF viewers treat very short delays as 100ms. */
const MIN_DELAY_MS = 20;
/** How many frames may wait in the GIF encoder's queue before rendering pauses. */
const MAX_QUEUED_FRAMES = 4;

export type GalleryFormat = "mp4" | "gif";

export interface GalleryRequest {
  media: LoadedMedia;
  style: StickerStyle;
  start: number;
  end: number;
  fps: number;
  /** Ignored for still images, which always become a PNG. */
  format: GalleryFormat;
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
}

export interface GalleryFile {
  blob: Blob;
  extension: "mp4" | "gif" | "png";
  width: number;
  height: number;
  frameCount: number;
  durationMs: number;
  /** True when the clip was longer than WhatsApp accepts and was cut short. */
  shortened: boolean;
}

/** Whether this browser has a video encoder at all (the codec is checked when exporting). */
export function canMakeVideo(): boolean {
  return typeof VideoEncoder !== "undefined";
}

function abortError(): DOMException {
  return new DOMException("Export cancelled", "AbortError");
}

/**
 * GIF stores frame times in hundredths of a second. Snapping timestamps (not
 * durations) to that grid keeps rounding from adding up over a long clip.
 */
function snapToGifClock(timeMs: number): number {
  return Math.round(timeMs / 10) * 10;
}

interface OutputRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The part of the 512x512 sticker canvas that holds artwork. */
function artworkRect(sourceWidth: number, sourceHeight: number, style: StickerStyle): OutputRect {
  if (style.fit === "crop") return { x: 0, y: 0, width: STICKER_SIZE, height: STICKER_SIZE };
  const layout = computeLayout(sourceWidth, sourceHeight, style.fit);
  return { x: layout.dx, y: layout.dy, width: layout.dw, height: layout.dh };
}

/* -------------------------------------------------------------------- GIF */

/** Thin promise wrapper around the GIF encoder worker. */
class GifWriter {
  private readonly worker: Worker;
  private queued = 0;
  private drained: (() => void) | null = null;
  private finished: ((data: ArrayBuffer) => void) | null = null;
  private failed: ((error: Error) => void) | null = null;
  private error: Error | null = null;

  constructor(width: number, height: number) {
    this.worker = new Worker(new URL("./gallery/gif.worker.ts", import.meta.url), { type: "module" });
    this.worker.onmessage = (event: MessageEvent<GifWorkerResponse>) => {
      const message = event.data;
      if (message.type === "frame") {
        this.queued -= 1;
        if (this.queued < MAX_QUEUED_FRAMES) {
          this.drained?.();
          this.drained = null;
        }
      } else if (message.type === "done") {
        this.finished?.(message.data);
      } else {
        this.fail(new Error(message.message));
      }
    };
    this.worker.onerror = (event) => this.fail(new Error(event.message || "GIF encoder crashed"));
    this.send({ type: "start", width, height });
  }

  private send(message: GifWorkerRequest, transfer: Transferable[] = []): void {
    this.worker.postMessage(message, transfer);
  }

  private fail(error: Error): void {
    this.error = error;
    this.failed?.(error);
    this.drained?.();
    this.drained = null;
  }

  /** Queue a frame; resolves once the encoder has room for another. */
  async add(pixels: Uint8ClampedArray, delayMs: number): Promise<void> {
    if (this.error) throw this.error;
    const buffer = pixels.buffer as ArrayBuffer;
    this.queued += 1;
    this.send({ type: "frame", data: buffer, delay: Math.max(MIN_DELAY_MS, delayMs) }, [buffer]);
    // Wait for the encoder to catch up so frames never pile up in memory.
    if (this.queued >= MAX_QUEUED_FRAMES) {
      await new Promise<void>((resolve) => {
        this.drained = resolve;
      });
    }
    if (this.error) throw this.error;
  }

  finish(): Promise<Blob> {
    return new Promise((resolve, reject) => {
      if (this.error) return reject(this.error);
      this.finished = (data) => resolve(new Blob([data], { type: "image/gif" }));
      this.failed = reject;
      this.send({ type: "finish" });
    });
  }

  dispose(): void {
    this.worker.terminate();
  }
}

/* -------------------------------------------------------------------- MP4 */

type Mediabunny = typeof import("mediabunny");

/** H.264 in MP4 through the browser's own video encoder (WebCodecs). */
class Mp4Writer {
  private finalized = false;

  private constructor(
    private readonly output: InstanceType<Mediabunny["Output"]>,
    private readonly source: InstanceType<Mediabunny["CanvasSource"]>,
    private readonly target: InstanceType<Mediabunny["BufferTarget"]>,
  ) {}

  static async create(canvas: HTMLCanvasElement, fps: number): Promise<Mp4Writer> {
    const mediabunny = await import("mediabunny");
    const supported = await mediabunny
      .canEncodeVideo("avc", { width: canvas.width, height: canvas.height })
      .catch(() => false);
    if (!supported) {
      throw new MediaError("This browser can't create an MP4 here. Make the GIF instead.");
    }

    const target = new mediabunny.BufferTarget();
    const output = new mediabunny.Output({
      // "in-memory" puts the index at the front, so phones can preview the file instantly.
      format: new mediabunny.Mp4OutputFormat({ fastStart: "in-memory" }),
      target,
    });
    const source = new mediabunny.CanvasSource(canvas, {
      codec: "avc",
      bitrate: mediabunny.QUALITY_HIGH,
      keyFrameInterval: 1,
    });
    output.addVideoTrack(source, { frameRate: fps });
    await output.start();
    return new Mp4Writer(output, source, target);
  }

  /** Encode whatever is on the canvas right now as the frame shown at the given time. */
  async add(timeMs: number, durationMs: number): Promise<void> {
    await this.source.add(timeMs / 1000, durationMs / 1000);
  }

  async finish(): Promise<Blob> {
    await this.output.finalize();
    this.finalized = true;
    if (!this.target.buffer) throw new Error("The video encoder produced no data.");
    return new Blob([this.target.buffer], { type: "video/mp4" });
  }

  /** Stops the encoder if the export was abandoned part-way. */
  dispose(): void {
    if (!this.finalized) this.output.cancel().catch(() => {});
  }
}

/* ------------------------------------------------------------------ entry */

function canvasToPng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("Couldn't create the image."))),
      "image/png",
    );
  });
}

/**
 * Render the clip as a file for the phone gallery.
 *
 * @throws MediaError with a user-facing message when the format isn't supported.
 * @throws DOMException (AbortError) when cancelled through the signal.
 */
export async function exportForGallery(request: GalleryRequest): Promise<GalleryFile> {
  const { media, style, signal } = request;
  const abortSignal = signal ?? new AbortController().signal;
  const isStill = media.kind === "still";
  const format: GalleryFile["extension"] = isStill ? "png" : request.format;

  const start = isStill ? 0 : request.start;
  const end = isStill ? 0 : Math.min(request.end, start + GALLERY_MAX_SECONDS);
  const shortened = !isStill && request.end - start > GALLERY_MAX_SECONDS + 0.01;
  const rangeMs = Math.round((end - start) * 1000);
  const fps = isStill ? 1 : format === "gif" ? Math.min(request.fps, GIF_MAX_FPS) : request.fps;
  const frameGapMs = Math.round(1000 / fps);

  for (let attempt = 0; ; attempt++) {
    const renderer = new StickerRenderer(undefined, false);
    const out = document.createElement("canvas");
    let outCtx: CanvasRenderingContext2D | null = null;
    let rect: OutputRect | null = null;
    let gif: GifWriter | null = null;
    let mp4: Mp4Writer | null = null;

    // GIF only: a frame is written once the next one arrives, because only then
    // is it known how long it stayed on screen.
    let held: { pixels: Uint8ClampedArray; timeMs: number } | null = null;
    let lastTimeMs = 0;
    let frameCount = 0;
    let durationMs = 0;

    try {
      for await (const frame of media.frames(start, end, fps, abortSignal)) {
        try {
          renderer.render(frame.draw, frame.width, frame.height, style);
          if (!rect || !outCtx) {
            rect = artworkRect(frame.width, frame.height, style);
            out.width = rect.width;
            out.height = rect.height;
            // GIF frames are read back every frame; keep that canvas in CPU memory.
            outCtx = out.getContext("2d", { willReadFrequently: format === "gif" });
            if (!outCtx) throw new MediaError("Canvas is not available in this browser.");
          }
        } finally {
          frame.release();
        }
        if (abortSignal.aborted) throw abortError();

        // Copy the artwork region of the sticker canvas onto the output canvas.
        if (format === "mp4") {
          // Video has no transparency; white is the least jarring backdrop.
          outCtx.fillStyle = "#fff";
          outCtx.fillRect(0, 0, rect.width, rect.height);
        } else {
          outCtx.clearRect(0, 0, rect.width, rect.height);
        }
        outCtx.drawImage(
          renderer.canvas,
          rect.x,
          rect.y,
          rect.width,
          rect.height,
          0,
          0,
          rect.width,
          rect.height,
        );

        if (isStill) break;
        const timeMs = Math.round(frame.time * 1000);

        if (format === "mp4") {
          mp4 ??= await Mp4Writer.create(out, fps);
          await mp4.add(timeMs, frameGapMs);
          frameCount += 1;
          lastTimeMs = timeMs;
        } else {
          gif ??= new GifWriter(rect.width, rect.height);
          const pixels = outCtx.getImageData(0, 0, rect.width, rect.height).data;
          // An unchanged frame just extends the one before it.
          if (held && diffRect(held.pixels, pixels, rect.width, rect.height) === null) continue;
          const snapped = snapToGifClock(timeMs);
          if (held) {
            const delay = Math.max(MIN_DELAY_MS, snapped - held.timeMs);
            await gif.add(held.pixels, delay);
            frameCount += 1;
            durationMs += delay;
          }
          held = { pixels, timeMs: snapped };
        }
        request.onProgress?.(rangeMs > 0 ? Math.min(0.95, timeMs / rangeMs) : 0.95);
      }
      if (abortSignal.aborted) throw abortError();
      if (!rect) throw new Error("No frames could be read from this file.");

      let blob: Blob;
      if (isStill) {
        blob = await canvasToPng(out);
        frameCount = 1;
      } else if (mp4) {
        blob = await mp4.finish();
        durationMs = Math.min(rangeMs, lastTimeMs + frameGapMs);
      } else if (gif && held) {
        // The last frame runs to the end of the trim.
        const delay = Math.max(MIN_DELAY_MS, snapToGifClock(rangeMs) - held.timeMs);
        await gif.add(held.pixels, delay);
        frameCount += 1;
        durationMs += delay;
        blob = await gif.finish();
      } else {
        throw new Error("No frames could be read from this file.");
      }

      request.onProgress?.(1);
      return {
        blob,
        extension: format,
        width: rect.width,
        height: rect.height,
        frameCount,
        durationMs,
        shortened,
      };
    } catch (error) {
      // The fast decoder failed; the source has switched to its fallback.
      if (error instanceof RetryableDecodeError && attempt === 0) continue;
      throw error;
    } finally {
      gif?.dispose();
      mp4?.dispose();
    }
  }
}
