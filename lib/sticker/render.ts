/**
 * Draws one sticker frame: the source image placed on a 512x512 transparent
 * canvas (fit or crop), plus optional meme-style captions.
 *
 * The live preview and the encoder both go through this file, so what the user
 * sees in the editor is exactly what ends up in the sticker.
 */

/** WhatsApp requires stickers to be exactly 512x512. */
export const STICKER_SIZE = 512;
/** WhatsApp recommends a 16px transparent margin around the artwork. */
export const STICKER_MARGIN = 16;

export type FitMode = "fit" | "crop";

export interface StickerStyle {
  fit: FitMode;
  topText: string;
  bottomText: string;
  /** CSS font-family used for captions (must already be loaded). */
  fontFamily: string;
}

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Draws a region of a source frame into a region of the target context. */
export type DrawSource = (
  ctx: Ctx2D,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
) => void;

/** Wrap anything `drawImage` accepts as a DrawSource. */
export function drawImageSource(image: CanvasImageSource): DrawSource {
  return (ctx, sx, sy, sw, sh, dx, dy, dw, dh) => {
    ctx.drawImage(image, sx, sy, sw, sh, dx, dy, dw, dh);
  };
}

export interface Layout {
  /** Region of the source to draw, in source pixels. */
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  /** Where it lands on the 512x512 canvas. */
  dx: number;
  dy: number;
  dw: number;
  dh: number;
}

export function computeLayout(sourceWidth: number, sourceHeight: number, fit: FitMode): Layout {
  const sw = Math.max(1, sourceWidth);
  const sh = Math.max(1, sourceHeight);

  if (fit === "crop") {
    // Centre-crop the source to a square and fill the whole canvas.
    const side = Math.min(sw, sh);
    return {
      sx: (sw - side) / 2,
      sy: (sh - side) / 2,
      sw: side,
      sh: side,
      dx: 0,
      dy: 0,
      dw: STICKER_SIZE,
      dh: STICKER_SIZE,
    };
  }

  // Fit inside the safe area, keeping the aspect ratio. Sizes are kept even so
  // the artwork is centred on whole pixels.
  const box = STICKER_SIZE - STICKER_MARGIN * 2;
  const scale = Math.min(box / sw, box / sh);
  const dw = Math.max(2, Math.min(box, Math.round((sw * scale) / 2) * 2));
  const dh = Math.max(2, Math.min(box, Math.round((sh * scale) / 2) * 2));
  return {
    sx: 0,
    sy: 0,
    sw,
    sh,
    dx: (STICKER_SIZE - dw) / 2,
    dy: (STICKER_SIZE - dh) / 2,
    dw,
    dh,
  };
}

function wrapLines(ctx: Ctx2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split(/\n/)) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    let line = "";
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (line && ctx.measureText(candidate).width > maxWidth) {
        lines.push(line);
        line = word;
      } else {
        line = candidate;
      }
    }
    if (line) lines.push(line);
  }
  return lines;
}

function drawCaption(
  ctx: Ctx2D,
  rawText: string,
  position: "top" | "bottom",
  box: { x: number; y: number; w: number; h: number },
  fontFamily: string,
): void {
  const text = rawText.trim().toUpperCase();
  if (!text) return;

  const maxWidth = box.w * 0.94;
  const maxSize = Math.round(Math.min(box.w, box.h * 1.4) * 0.15);
  const minSize = 16;

  // Shrink until the caption fits in two lines and no line overflows.
  let size = Math.max(minSize, maxSize);
  let lines: string[] = [];
  for (;;) {
    ctx.font = `${size}px ${fontFamily}`;
    lines = wrapLines(ctx, text, maxWidth);
    const widest = Math.max(...lines.map((line) => ctx.measureText(line).width));
    if ((lines.length <= 2 && widest <= maxWidth) || size <= minSize) break;
    size -= 2;
  }

  const lineHeight = size * 1.12;
  const pad = Math.max(6, size * 0.2);
  const blockHeight = lines.length * lineHeight;
  const firstCenter =
    position === "top"
      ? box.y + pad + lineHeight / 2
      : box.y + box.h - pad - blockHeight + lineHeight / 2;

  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  ctx.miterLimit = 2;
  ctx.lineWidth = Math.max(3, size / 5.5);
  ctx.strokeStyle = "#000";
  ctx.fillStyle = "#fff";
  const centerX = box.x + box.w / 2;
  lines.forEach((line, index) => {
    const y = firstCenter + index * lineHeight;
    ctx.strokeText(line, centerX, y, maxWidth);
    ctx.fillText(line, centerX, y, maxWidth);
  });
  ctx.restore();
}

export class StickerRenderer {
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private scratch: HTMLCanvasElement | null = null;

  /**
   * @param canvas   Canvas to draw on (created if omitted). Resized to 512x512.
   * @param readback True when pixels will be read back every frame (encoding);
   *                 keeps the canvas in CPU memory so getImageData is fast.
   */
  constructor(canvas?: HTMLCanvasElement, readback = false) {
    this.canvas = canvas ?? document.createElement("canvas");
    this.canvas.width = STICKER_SIZE;
    this.canvas.height = STICKER_SIZE;
    const ctx = this.canvas.getContext("2d", { willReadFrequently: readback });
    if (!ctx) throw new Error("Canvas is not available in this browser.");
    this.ctx = ctx;
  }

  /**
   * @param detail 1 = full sharpness. Lower values render the artwork at a
   *               reduced internal resolution and scale it back up, trading
   *               fine detail for a much smaller file. Captions stay sharp.
   */
  render(
    draw: DrawSource,
    sourceWidth: number,
    sourceHeight: number,
    style: StickerStyle,
    detail = 1,
  ): void {
    const { ctx } = this;
    const layout = computeLayout(sourceWidth, sourceHeight, style.fit);

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, STICKER_SIZE, STICKER_SIZE);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";

    if (detail < 0.999) {
      const w = Math.max(2, Math.round(layout.dw * detail));
      const h = Math.max(2, Math.round(layout.dh * detail));
      const scratch = (this.scratch ??= document.createElement("canvas"));
      if (scratch.width !== w || scratch.height !== h) {
        scratch.width = w;
        scratch.height = h;
      }
      const sctx = scratch.getContext("2d");
      if (!sctx) throw new Error("Canvas is not available in this browser.");
      sctx.clearRect(0, 0, w, h);
      sctx.imageSmoothingEnabled = true;
      sctx.imageSmoothingQuality = "high";
      draw(sctx, layout.sx, layout.sy, layout.sw, layout.sh, 0, 0, w, h);
      ctx.drawImage(scratch, 0, 0, w, h, layout.dx, layout.dy, layout.dw, layout.dh);
    } else {
      draw(ctx, layout.sx, layout.sy, layout.sw, layout.sh, layout.dx, layout.dy, layout.dw, layout.dh);
    }

    if (style.topText || style.bottomText) {
      const box =
        style.fit === "crop"
          ? {
              x: STICKER_MARGIN,
              y: STICKER_MARGIN,
              w: STICKER_SIZE - STICKER_MARGIN * 2,
              h: STICKER_SIZE - STICKER_MARGIN * 2,
            }
          : { x: layout.dx, y: layout.dy, w: layout.dw, h: layout.dh };
      drawCaption(ctx, style.topText, "top", box, style.fontFamily);
      drawCaption(ctx, style.bottomText, "bottom", box, style.fontFamily);
    }
  }

  /** Current canvas contents as tightly packed RGBA. */
  readPixels(): Uint8ClampedArray<ArrayBuffer> {
    const { data } = this.ctx.getImageData(0, 0, STICKER_SIZE, STICKER_SIZE);
    return data as Uint8ClampedArray<ArrayBuffer>;
  }
}
