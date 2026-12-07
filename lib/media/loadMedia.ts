import { findSound, type SoundSource } from "@/lib/sound/source";
import { drawImageSource, type DrawSource } from "@/lib/sticker/render";
import { GifDecoder } from "./gifDecoder";
import { formatFromHints, isVideoFormat, sniffFormat, type MediaFormat } from "./sniff";

/**
 * Opens a GIF, video or image and exposes it through one interface:
 * a live preview for the editor, and a frame iterator for the encoder.
 */

/** Something that can be drawn onto a canvas, with its natural size. */
export interface Drawable {
  draw: DrawSource;
  width: number;
  height: number;
}

export interface ExtractedFrame extends Drawable {
  /** Seconds since the start of the requested range. */
  time: number;
  /** Must be called once the frame has been drawn. */
  release(): void;
}

export interface LoadedMedia {
  readonly kind: "video" | "animation" | "still";
  readonly name: string;
  readonly width: number;
  readonly height: number;
  /** Seconds; 0 for still images. */
  readonly duration: number;
  /**
   * Frames shown during [start, end), in order, never closer together than
   * 1/maxFps. Sources slower than maxFps keep their own timing.
   */
  frames(
    start: number,
    end: number,
    maxFps: number,
    signal: AbortSignal,
  ): AsyncGenerator<ExtractedFrame, void, void>;
  /** What the editor should draw right now while looping over [start, end). */
  previewFrame(start: number, end: number): Drawable | null;
  setPreviewPlaying(playing: boolean): void;
  /** The file's own audio, or null for GIFs, images and silent videos. */
  readonly audio: SoundSource | null;
  /** Seconds into the preview loop right now; null when nothing moves (still images). */
  previewPosition(start: number, end: number): number | null;
  /** Jump the preview back to the start of the loop (used when recording begins). */
  restartPreview(start: number): void;
  dispose(): void;
}

/** An error whose message can be shown to the user as-is. */
export class MediaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MediaError";
  }
}

/** Thrown when a decode path failed but another one is worth trying. */
export class RetryableDecodeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RetryableDecodeError";
  }
}

const MAX_IN_MEMORY_BYTES = 80 * 1024 * 1024;
/** Telegram caps .tgs files at 64 KB; plain Lottie JSON can be larger. */
const MAX_LOTTIE_BYTES = 8 * 1024 * 1024;
/**
 * How much closer than 1/maxFps two kept frames may be, as a fraction of that
 * gap. Lets a 12.5 fps GIF pass a 12 fps cap untouched instead of losing every
 * second frame, while 24 or 30 fps video is still thinned out evenly.
 */
const FRAME_GAP_TOLERANCE = 0.1;

function once(target: EventTarget, success: string, failure: string, timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      target.removeEventListener(success, onSuccess);
      target.removeEventListener(failure, onFailure);
    };
    const onSuccess = () => {
      cleanup();
      resolve();
    };
    const onFailure = () => {
      cleanup();
      reject(new Error(`${failure} event`));
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("timeout"));
    }, timeoutMs);
    target.addEventListener(success, onSuccess);
    target.addEventListener(failure, onFailure);
  });
}

/* ------------------------------------------------------------------ video */

type MediabunnyModule = typeof import("mediabunny");

interface WebCodecsTrack {
  module: MediabunnyModule;
  input: InstanceType<MediabunnyModule["Input"]>;
  track: InstanceType<MediabunnyModule["InputVideoTrack"]>;
  firstTimestamp: number;
}

class VideoMedia implements LoadedMedia {
  readonly kind = "video" as const;
  private playing = true;
  private playBlocked = false;
  private disposed = false;

  private constructor(
    readonly name: string,
    private readonly video: HTMLVideoElement,
    private readonly objectUrl: string,
    readonly width: number,
    readonly height: number,
    readonly duration: number,
    private webcodecs: WebCodecsTrack | null,
    readonly audio: SoundSource | null,
  ) {}

  static async open(blob: Blob, name: string): Promise<VideoMedia> {
    const objectUrl = URL.createObjectURL(blob);
    const video = document.createElement("video");
    video.muted = true;
    video.defaultMuted = true;
    video.playsInline = true;
    video.preload = "auto";
    video.setAttribute("muted", "");
    video.setAttribute("playsinline", "");
    video.src = objectUrl;

    try {
      await once(video, "loadedmetadata", "error", 20_000);
    } catch {
      URL.revokeObjectURL(objectUrl);
      throw new MediaError("Your browser can't play this video format. Try an MP4 or a GIF.");
    }

    if (!video.videoWidth || !video.videoHeight) {
      URL.revokeObjectURL(objectUrl);
      throw new MediaError("That file has no video track.");
    }

    const webcodecs = await VideoMedia.openWebCodecs(blob);

    let duration = video.duration;
    if (!Number.isFinite(duration) || duration <= 0) {
      // Some WebM files carry no duration; the demuxer can still compute it.
      duration = 0;
      if (webcodecs) {
        try {
          duration = (await webcodecs.track.computeDuration()) - webcodecs.firstTimestamp;
        } catch {
          duration = 0;
        }
      }
    }
    if (!Number.isFinite(duration) || duration <= 0) {
      webcodecs?.input.dispose();
      URL.revokeObjectURL(objectUrl);
      throw new MediaError("Couldn't work out how long that video is.");
    }

    // The element stays muted: the video's sound is read separately and played
    // by the sound engine, so it can be mixed, trimmed and exported.
    const audio = await findSound(blob, { origin: webcodecs?.firstTimestamp ?? 0 });

    const media = new VideoMedia(
      name,
      video,
      objectUrl,
      video.videoWidth,
      video.videoHeight,
      duration,
      webcodecs,
      audio,
    );
    // Kick off decoding so the first preview frame is ready quickly.
    video.play().catch(() => {
      media.playBlocked = true;
    });
    return media;
  }

  /** Try to set up exact, hardware-backed frame access through WebCodecs. */
  private static async openWebCodecs(blob: Blob): Promise<WebCodecsTrack | null> {
    if (typeof VideoDecoder === "undefined") return null;
    try {
      const mediabunny = await import("mediabunny");
      const input = new mediabunny.Input({
        source: new mediabunny.BlobSource(blob),
        formats: [mediabunny.MP4, mediabunny.QTFF, mediabunny.WEBM, mediabunny.MATROSKA],
      });
      try {
        const track = await input.getPrimaryVideoTrack();
        if (!track || !(await track.canDecode())) {
          input.dispose();
          return null;
        }
        const firstTimestamp = await track.getFirstTimestamp();
        return { module: mediabunny, input, track, firstTimestamp };
      } catch {
        input.dispose();
        return null;
      }
    } catch {
      return null;
    }
  }

  frames(start: number, end: number, maxFps: number, signal: AbortSignal) {
    return this.webcodecs
      ? this.framesFromDecoder(this.webcodecs, start, end, maxFps, signal)
      : this.framesFromElement(start, end, maxFps, signal);
  }

  /** Exact frames with their real timestamps, decoded sequentially. */
  private async *framesFromDecoder(
    webcodecs: WebCodecsTrack,
    start: number,
    end: number,
    maxFps: number,
    signal: AbortSignal,
  ): AsyncGenerator<ExtractedFrame, void, void> {
    const { module, track, firstTimestamp } = webcodecs;
    const minGap = 1 / maxFps;
    let nextKeep = -Infinity;
    let yielded = 0;

    try {
      const sink = new module.VideoSampleSink(track);
      for await (const sample of sink.samples(firstTimestamp + start, firstTimestamp + end)) {
        if (signal.aborted) {
          sample.close();
          return;
        }
        const time = Math.max(0, sample.timestamp - firstTimestamp - start);
        if (time < nextKeep - minGap * FRAME_GAP_TOLERANCE) {
          sample.close();
          continue;
        }
        nextKeep = time + minGap;
        yielded++;
        yield {
          time,
          width: sample.displayWidth,
          height: sample.displayHeight,
          draw: (ctx, sx, sy, sw, sh, dx, dy, dw, dh) => {
            sample.draw(ctx, sx, sy, sw, sh, dx, dy, dw, dh);
          },
          release: () => sample.close(),
        };
      }
    } catch (error) {
      if (signal.aborted) return;
      // Give up on WebCodecs for this file; the caller restarts via <video>.
      this.webcodecs = null;
      webcodecs.input.dispose();
      throw new RetryableDecodeError(error instanceof Error ? error.message : String(error));
    }

    if (yielded === 0 && !signal.aborted) {
      this.webcodecs = null;
      webcodecs.input.dispose();
      throw new RetryableDecodeError("The decoder returned no frames");
    }
  }

  /** Fallback: step a <video> element through the range by seeking. */
  private async *framesFromElement(
    start: number,
    end: number,
    maxFps: number,
    signal: AbortSignal,
  ): AsyncGenerator<ExtractedFrame, void, void> {
    const video = this.video;
    video.pause();
    const step = 1 / maxFps;
    const count = Math.max(1, Math.ceil((end - start) * maxFps - 1e-6));
    const lastSeekable = Math.max(0, this.duration - 0.001);

    for (let i = 0; i < count; i++) {
      if (signal.aborted) return;
      const time = i * step;
      await this.seek(Math.min(start + time + 0.001, lastSeekable));
      if (signal.aborted) return;
      yield {
        time,
        width: video.videoWidth,
        height: video.videoHeight,
        draw: drawImageSource(video),
        release: () => {},
      };
    }
  }

  private async seek(time: number): Promise<void> {
    const video = this.video;
    if (Math.abs(video.currentTime - time) > 1e-4 || video.seeking) {
      const seeked = once(video, "seeked", "error", 8_000);
      video.currentTime = time;
      try {
        await seeked;
      } catch {
        throw new MediaError("Reading frames from this video stalled. Try a shorter clip.");
      }
    }
    // Some browsers fire "seeked" a moment before the new frame can be drawn.
    if (video.readyState < 2) {
      await once(video, "canplay", "error", 3_000).catch(() => {});
    }
    if ("requestVideoFrameCallback" in video) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 60);
        video.requestVideoFrameCallback(() => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
  }

  previewFrame(start: number, end: number): Drawable | null {
    const video = this.video;
    if (this.disposed || video.readyState < 2) return null;

    const time = video.currentTime;
    if (!video.seeking && (time < start - 0.08 || time >= end - 0.02 || video.ended)) {
      video.currentTime = start;
    }
    if (this.playing && video.paused && !this.playBlocked) {
      video.play().catch(() => {
        this.playBlocked = true;
      });
    }
    return { draw: drawImageSource(video), width: video.videoWidth, height: video.videoHeight };
  }

  setPreviewPlaying(playing: boolean): void {
    this.playing = playing;
    if (playing) {
      // Called from a tap, so playback that was blocked may now be allowed.
      this.playBlocked = false;
    } else {
      this.video.pause();
    }
  }

  previewPosition(start: number, end: number): number | null {
    // While seeking back to the loop start, currentTime already reports the target.
    return Math.min(Math.max(0, this.video.currentTime - start), Math.max(0, end - start));
  }

  restartPreview(start: number): void {
    if (!this.disposed) this.video.currentTime = start;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.video.pause();
    this.video.removeAttribute("src");
    this.video.load();
    URL.revokeObjectURL(this.objectUrl);
    this.webcodecs?.input.dispose();
    this.webcodecs = null;
    this.audio?.dispose();
  }
}

/* -------------------------------------------------------------------- GIF */

class GifMedia implements LoadedMedia {
  readonly kind: "animation" | "still";
  readonly audio = null;
  readonly width: number;
  readonly height: number;
  readonly duration: number;
  /** Shows the decoder's current frame; what the renderer draws from. */
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly image: ImageData;
  private readonly drawable: Drawable;
  private painted = false;
  private clockStart = performance.now();
  private pausedAt: number | null = null;

  constructor(
    readonly name: string,
    private readonly gif: GifDecoder,
  ) {
    this.kind = gif.frameCount > 1 ? "animation" : "still";
    this.width = gif.width;
    this.height = gif.height;
    this.duration = gif.frameCount > 1 ? gif.duration : 0;

    this.canvas = document.createElement("canvas");
    this.canvas.width = gif.width;
    this.canvas.height = gif.height;
    const ctx = this.canvas.getContext("2d");
    if (!ctx) throw new MediaError("Canvas is not available in this browser.");
    this.ctx = ctx;
    // Wraps the decoder's own buffer, so painting needs no copy.
    this.image = new ImageData(gif.rgba, gif.width, gif.height);
    this.drawable = { draw: drawImageSource(this.canvas), width: gif.width, height: gif.height };
  }

  /** Decode up to a frame and put it on the canvas. */
  private show(index: number): void {
    if (this.gif.seek(index) || !this.painted) {
      this.ctx.putImageData(this.image, 0, 0);
      this.painted = true;
    }
  }

  async *frames(
    start: number,
    end: number,
    maxFps: number,
    signal: AbortSignal,
  ): AsyncGenerator<ExtractedFrame, void, void> {
    const { gif } = this;
    const minGap = 1 / maxFps;
    let nextKeep = -Infinity;

    const first = this.kind === "still" ? 0 : gif.frameIndexAt(start);
    const last = this.kind === "still" ? 0 : gif.frameCount - 1;
    for (let index = first; index <= last; index++) {
      if (signal.aborted) return;
      const frameStart = gif.frameStarts[index];
      if (index > first && frameStart >= end - 1e-6) break;
      const time = Math.max(0, frameStart - start);
      if (time < nextKeep - minGap * FRAME_GAP_TOLERANCE) continue;
      nextKeep = time + minGap;
      this.show(index);
      yield { ...this.drawable, time, release: () => {} };
    }
  }

  previewFrame(start: number, end: number): Drawable | null {
    const { gif } = this;
    if (this.kind === "still") {
      this.show(0);
    } else {
      const span = Math.max(0.02, end - start);
      const now = this.pausedAt ?? performance.now();
      const elapsed = Math.max(0, (now - this.clockStart) / 1000);
      this.show(gif.frameIndexAt(start + (elapsed % span)));
    }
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
    if (this.kind === "still") return null;
    const span = Math.max(0.02, end - start);
    const now = this.pausedAt ?? performance.now();
    return (Math.max(0, now - this.clockStart) / 1000) % span;
  }

  restartPreview(): void {
    this.clockStart = performance.now();
    if (this.pausedAt !== null) this.pausedAt = this.clockStart;
  }

  dispose(): void {}
}

/* ------------------------------------------------------------ still image */

class StillMedia implements LoadedMedia {
  readonly kind = "still" as const;
  readonly duration = 0;
  readonly audio = null;
  readonly width: number;
  readonly height: number;
  private readonly drawable: Drawable;

  private constructor(
    readonly name: string,
    private readonly image: HTMLImageElement,
    private readonly objectUrl: string,
  ) {
    this.width = image.naturalWidth;
    this.height = image.naturalHeight;
    this.drawable = { draw: drawImageSource(image), width: this.width, height: this.height };
  }

  static async open(blob: Blob, name: string): Promise<StillMedia> {
    const objectUrl = URL.createObjectURL(blob);
    const image = new Image();
    image.decoding = "async";
    image.src = objectUrl;
    try {
      await image.decode();
    } catch {
      URL.revokeObjectURL(objectUrl);
      throw new MediaError("Your browser can't open this image format.");
    }
    if (!image.naturalWidth || !image.naturalHeight) {
      URL.revokeObjectURL(objectUrl);
      throw new MediaError("That image appears to be empty.");
    }
    return new StillMedia(name, image, objectUrl);
  }

  async *frames(
    _start: number,
    _end: number,
    _maxFps: number,
    signal: AbortSignal,
  ): AsyncGenerator<ExtractedFrame, void, void> {
    if (signal.aborted) return;
    yield { ...this.drawable, time: 0, release: () => {} };
  }

  previewFrame(): Drawable | null {
    return this.drawable;
  }

  setPreviewPlaying(): void {}

  previewPosition(): number | null {
    return null;
  }

  restartPreview(): void {}

  dispose(): void {
    URL.revokeObjectURL(this.objectUrl);
  }
}

/* ------------------------------------------------------------------ entry */

/** Open any supported media file. Throws MediaError with a user-facing message. */
export async function loadMedia(blob: Blob, name: string): Promise<LoadedMedia> {
  if (blob.size === 0) throw new MediaError("That file is empty.");

  const head = new Uint8Array(await blob.slice(0, 64).arrayBuffer());
  const format: MediaFormat | null = sniffFormat(head) ?? formatFromHints(blob.type, name);

  if (!format) {
    throw new MediaError("That isn't a GIF, video, image or Telegram sticker this app can read.");
  }

  if (isVideoFormat(format)) return VideoMedia.open(blob, name);

  if (format === "tgs" || format === "lottie") {
    if (blob.size > MAX_LOTTIE_BYTES) {
      throw new MediaError("That animation file is too large to open.");
    }
    // Loaded on demand: the Lottie renderer is only needed for Telegram stickers.
    const { openLottie } = await import("./lottieMedia");
    return openLottie(blob, name, format === "tgs");
  }

  if (format === "gif") {
    if (blob.size > MAX_IN_MEMORY_BYTES) {
      throw new MediaError("That GIF is too large to open in the browser (over 80 MB).");
    }
    try {
      return new GifMedia(name, new GifDecoder(await blob.arrayBuffer()));
    } catch {
      // Damaged GIF: let the browser's own decoder show at least the first frame.
      return StillMedia.open(blob, name);
    }
  }

  return StillMedia.open(blob, name);
}
