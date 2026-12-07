import type { AnimationItem } from "lottie-web";
import { drawImageSource } from "@/lib/sticker/render";
import { MediaError, type Drawable, type ExtractedFrame, type LoadedMedia } from "./loadMedia";

/**
 * Telegram animated stickers (.tgs) and plain Lottie JSON.
 *
 * A .tgs file is a gzip-compressed Lottie animation: vector shapes described
 * as JSON, 512x512, up to three seconds. It is drawn frame by frame with
 * lottie-web's canvas renderer, so any frame can be produced exactly, at any
 * frame rate, with real transparency.
 */

/** Longest side of the canvas the animation is drawn on (the sticker size). */
const RENDER_SIZE = 512;
/** Guards against a tiny .tgs that inflates to something enormous. */
const MAX_JSON_BYTES = 24 * 1024 * 1024;

interface LottieData {
  w: number;
  h: number;
  fr: number;
  ip: number;
  op: number;
  layers: unknown[];
}

function isLottieData(value: unknown): value is LottieData {
  if (typeof value !== "object" || value === null) return false;
  const data = value as Record<string, unknown>;
  return (
    Array.isArray(data.layers) &&
    [data.w, data.h, data.fr, data.ip, data.op].every(
      (field) => typeof field === "number" && Number.isFinite(field),
    ) &&
    (data.w as number) > 0 &&
    (data.h as number) > 0 &&
    (data.fr as number) > 0 &&
    (data.op as number) > (data.ip as number)
  );
}

/** Inflate gzip data, refusing to produce more than `limit` bytes. */
async function gunzip(bytes: Uint8Array, limit: number): Promise<Uint8Array> {
  const { Gunzip } = await import("fflate");
  const chunks: Uint8Array[] = [];
  let total = 0;
  const inflater = new Gunzip((chunk) => {
    total += chunk.length;
    if (total > limit) throw new MediaError("That animation file is too large to open.");
    chunks.push(chunk);
  });
  inflater.push(bytes, true);

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

class LottieMedia implements LoadedMedia {
  readonly kind = "animation" as const;
  readonly audio = null;
  readonly width: number;
  readonly height: number;
  readonly duration: number;
  private readonly drawable: Drawable;
  private shownFrame = -1;
  private clockStart = performance.now();
  private pausedAt: number | null = null;

  constructor(
    readonly name: string,
    private readonly animation: AnimationItem,
    canvas: HTMLCanvasElement,
  ) {
    this.width = canvas.width;
    this.height = canvas.height;
    this.duration = animation.totalFrames / animation.frameRate;
    this.drawable = { draw: drawImageSource(canvas), width: canvas.width, height: canvas.height };
  }

  /** Draw the frame for a moment in time (seconds) onto the canvas. */
  private show(time: number): void {
    const lastFrame = Math.max(0, this.animation.totalFrames - 1);
    const frame = Math.max(0, Math.min(lastFrame, time * this.animation.frameRate));
    if (frame === this.shownFrame) return;
    // Synchronous for the canvas renderer: the canvas is up to date on return.
    this.animation.goToAndStop(frame, true);
    this.shownFrame = frame;
  }

  async *frames(
    start: number,
    end: number,
    maxFps: number,
    signal: AbortSignal,
  ): AsyncGenerator<ExtractedFrame, void, void> {
    // Vector animation: sample it at exactly the frame rate asked for.
    const fps = Math.min(maxFps, this.animation.frameRate);
    const count = Math.max(1, Math.ceil((end - start) * fps - 1e-6));
    for (let index = 0; index < count; index++) {
      if (signal.aborted) return;
      const time = index / fps;
      this.show(start + time);
      yield { ...this.drawable, time, release: () => {} };
    }
  }

  previewFrame(start: number, end: number): Drawable | null {
    const span = Math.max(0.02, end - start);
    const now = this.pausedAt ?? performance.now();
    const elapsed = Math.max(0, (now - this.clockStart) / 1000);
    this.show(start + (elapsed % span));
    return this.drawable;
  }

  setPreviewPlaying(playing: boolean): void {
    if (playing && this.pausedAt !== null) {
      this.clockStart += performance.now() - this.pausedAt;
      this.pausedAt = null;
    } else if (!playing && this.pausedAt === null) {
      this.pausedAt = performance.now();
    }
  }

  previewPosition(start: number, end: number): number | null {
    const span = Math.max(0.02, end - start);
    const now = this.pausedAt ?? performance.now();
    return (Math.max(0, now - this.clockStart) / 1000) % span;
  }

  restartPreview(): void {
    this.clockStart = performance.now();
    if (this.pausedAt !== null) this.pausedAt = this.clockStart;
  }

  dispose(): void {
    this.animation.destroy();
  }
}

/** Open a .tgs (gzipped) or .json Lottie animation. */
export async function openLottie(blob: Blob, name: string, gzipped: boolean): Promise<LoadedMedia> {
  let bytes: Uint8Array = new Uint8Array(await blob.arrayBuffer());
  let data: unknown;
  try {
    if (gzipped) bytes = await gunzip(bytes, MAX_JSON_BYTES);
    data = JSON.parse(new TextDecoder().decode(bytes));
  } catch (error) {
    if (error instanceof MediaError) throw error;
    throw new MediaError("That file isn't a Telegram animated sticker this app can read.");
  }
  if (!isLottieData(data)) {
    throw new MediaError("That file isn't a Telegram animated sticker this app can read.");
  }

  const scale = RENDER_SIZE / Math.max(data.w, data.h);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(2, Math.round(data.w * scale));
  canvas.height = Math.max(2, Math.round(data.h * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new MediaError("Canvas is not available in this browser.");

  // The light canvas build leaves out expressions, which Telegram forbids in stickers anyway.
  const { default: lottie } = await import("lottie-web/build/player/lottie_light_canvas");
  const animation = lottie.loadAnimation({
    renderer: "canvas",
    loop: false,
    autoplay: false,
    animationData: data,
    rendererSettings: {
      // Draw onto our own canvas, at exactly its pixel size.
      context,
      clearCanvas: true,
      dpr: 1,
    },
    // lottie-web's types insist on a container element; with a context it needs none.
  } as unknown as Parameters<typeof lottie.loadAnimation>[0]);

  if (!animation.isLoaded) {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new MediaError("That animation took too long to open.")),
        10_000,
      );
      animation.addEventListener("DOMLoaded", () => {
        clearTimeout(timer);
        resolve();
      });
      animation.addEventListener("data_failed", () => {
        clearTimeout(timer);
        reject(new MediaError("That animation couldn't be read."));
      });
    });
  }

  if (!(animation.totalFrames > 0) || !(animation.frameRate > 0)) {
    animation.destroy();
    throw new MediaError("That animation has no frames.");
  }
  return new LottieMedia(name, animation, canvas);
}
