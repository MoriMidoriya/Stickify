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

/** How far the picture can be zoomed out and in. */
export const MIN_ZOOM = 0.4;
export const MAX_ZOOM = 4;
/** How much smaller or larger than the automatic size captions can be made. */
export const MIN_CAPTION_SCALE = 0.5;
export const MAX_CAPTION_SCALE = 1.6;
export const DEFAULT_CAPTION_COLOR = "#ffffff";

/** Where the picture sits on the sticker. */
export interface Framing {
  /** The starting point: everything visible with a margin, or the square filled. */
  fit: FitMode;
  /** 1 = exactly as `fit` places it; larger zooms in, smaller shrinks the picture. */
  zoom?: number;
  /**
   * How far the picture's centre is moved from the middle of the sticker, as
   * a fraction of the sticker's size (0.25 = a quarter of the sticker to the
   * right or down).
   */
  offsetX?: number;
  offsetY?: number;
}

export interface StickerStyle extends Framing {
  topText: string;
  bottomText: string;
  /** CSS font-family used for captions (must already be loaded). */
  fontFamily: string;
  /** 1 = the automatic size. */
  captionScale?: number;
  /** Fill colour as #rrggbb; the outline is black or white, whichever stands out. */
  captionColor?: string;
  /** 0 = at its edge of the picture, 1 = in the middle. */
  topTextShift?: number;
  bottomTextShift?: number;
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

function within(value: number | undefined, min: number, max: number, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.min(Math.max(value, min), Math.max(min, max));
}

/** The picture's size on the sticker before anything is cut off, and its scale from source pixels. */
function placedSize(sw: number, sh: number, fit: FitMode, zoom: number) {
  const box = STICKER_SIZE - STICKER_MARGIN * 2;
  const base = fit === "crop" ? STICKER_SIZE / Math.min(sw, sh) : Math.min(box / sw, box / sh);
  const scale = base * zoom;
  return { width: sw * scale, height: sh * scale, scale };
}

/**
 * How far the picture may be moved each way, as fractions of the sticker's
 * size. A picture larger than the sticker can move until its edge reaches the
 * sticker's edge (it always covers it); a smaller one can move until it
 * touches the edge (it always stays whole).
 */
export function offsetLimits(
  sourceWidth: number,
  sourceHeight: number,
  framing: Pick<Framing, "fit" | "zoom">,
): { x: number; y: number } {
  const zoom = within(framing.zoom, MIN_ZOOM, MAX_ZOOM, 1);
  const { width, height } = placedSize(Math.max(1, sourceWidth), Math.max(1, sourceHeight), framing.fit, zoom);
  return {
    x: Math.abs(width - STICKER_SIZE) / 2 / STICKER_SIZE,
    y: Math.abs(height - STICKER_SIZE) / 2 / STICKER_SIZE,
  };
}

/** Whether the picture is wider or taller than the sticker, so that part of it is cut off that way. */
export function cutOff(
  sourceWidth: number,
  sourceHeight: number,
  framing: Pick<Framing, "fit" | "zoom">,
): { x: boolean; y: boolean } {
  const zoom = within(framing.zoom, MIN_ZOOM, MAX_ZOOM, 1);
  const { width, height } = placedSize(Math.max(1, sourceWidth), Math.max(1, sourceHeight), framing.fit, zoom);
  return { x: width > STICKER_SIZE + 0.5, y: height > STICKER_SIZE + 0.5 };
}

/** A framing with every number filled in and inside what the picture allows. */
export function clampFraming(sourceWidth: number, sourceHeight: number, framing: Framing): Required<Framing> {
  const zoom = within(framing.zoom, MIN_ZOOM, MAX_ZOOM, 1);
  const limits = offsetLimits(sourceWidth, sourceHeight, { fit: framing.fit, zoom });
  return {
    fit: framing.fit,
    zoom,
    offsetX: within(framing.offsetX, -limits.x, limits.x, 0),
    offsetY: within(framing.offsetY, -limits.y, limits.y, 0),
  };
}

export function computeLayout(sourceWidth: number, sourceHeight: number, framing: Framing): Layout {
  const sw = Math.max(1, sourceWidth);
  const sh = Math.max(1, sourceHeight);
  const { fit, zoom, offsetX, offsetY } = clampFraming(sw, sh, framing);

  if (zoom !== 1 || offsetX !== 0 || offsetY !== 0) {
    // Zoomed or moved: place the whole picture, then keep the part that lands on the sticker.
    const placed = placedSize(sw, sh, fit, zoom);
    const left = STICKER_SIZE / 2 + offsetX * STICKER_SIZE - placed.width / 2;
    const top = STICKER_SIZE / 2 + offsetY * STICKER_SIZE - placed.height / 2;
    const dx = Math.max(0, Math.round(left));
    const dy = Math.max(0, Math.round(top));
    const even = (size: number) => Math.max(2, size - (size % 2));
    const dw = even(Math.min(STICKER_SIZE, Math.round(left + placed.width)) - dx);
    const dh = even(Math.min(STICKER_SIZE, Math.round(top + placed.height)) - dy);
    const sx = Math.min(Math.max(0, (dx - left) / placed.scale), sw - 1);
    const sy = Math.min(Math.max(0, (dy - top) / placed.scale), sh - 1);
    return {
      sx,
      sy,
      sw: Math.max(1, Math.min(sw - sx, dw / placed.scale)),
      sh: Math.max(1, Math.min(sh - sy, dh / placed.scale)),
      dx,
      dy,
      dw,
      dh,
    };
  }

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

/**
 * Where captions go: over the picture, but never in the sticker's outer
 * margin. A picture that was shrunk leaves the captions the whole sticker,
 * so text can sit around it.
 */
export function captionBox(layout: Layout, zoom: number | undefined) {
  const left = STICKER_MARGIN;
  const right = STICKER_SIZE - STICKER_MARGIN;
  if (zoom !== undefined && zoom < 1) return { x: left, y: left, w: right - left, h: right - left };
  const x = Math.max(left, layout.dx);
  const y = Math.max(left, layout.dy);
  return {
    x,
    y,
    w: Math.max(1, Math.min(right, layout.dx + layout.dw) - x),
    h: Math.max(1, Math.min(right, layout.dy + layout.dh) - y),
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

interface CaptionLook {
  fontFamily: string;
  /** 1 = the automatic size. */
  scale: number;
  /** #rrggbb */
  color: string;
  /** 0 = at its edge of the box, 1 = in the middle. */
  shift: number;
}

/** A valid #rrggbb colour, or white. */
export function captionColor(value: string | undefined): string {
  return value && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : DEFAULT_CAPTION_COLOR;
}

/** Black around light text, white around dark text. */
export function captionOutline(color: string): string {
  const rgb = Number.parseInt(captionColor(color).slice(1), 16);
  const brightness = (0.299 * (rgb >> 16) + 0.587 * ((rgb >> 8) & 255) + 0.114 * (rgb & 255)) / 255;
  return brightness < 0.4 ? "#ffffff" : "#000000";
}

function drawCaption(
  ctx: Ctx2D,
  rawText: string,
  position: "top" | "bottom",
  box: { x: number; y: number; w: number; h: number },
  look: CaptionLook,
): void {
  const text = rawText.trim().toUpperCase();
  if (!text) return;
  const { fontFamily } = look;

  const maxWidth = box.w * 0.94;
  const maxSize = Math.round(Math.min(box.w, box.h * 1.4) * 0.15 * look.scale);
  const minSize = Math.round(16 * Math.min(1, look.scale));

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
  // From its edge of the box (shift 0) to the middle of it (shift 1).
  const travel = Math.max(0, box.h / 2 - blockHeight / 2 - pad) * look.shift;
  const firstCenter =
    position === "top"
      ? box.y + pad + travel + lineHeight / 2
      : box.y + box.h - pad - travel - blockHeight + lineHeight / 2;

  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  ctx.miterLimit = 2;
  ctx.lineWidth = Math.max(3, size / 5.5);
  ctx.strokeStyle = captionOutline(look.color);
  ctx.fillStyle = look.color;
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
    const layout = computeLayout(sourceWidth, sourceHeight, style);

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
      const box = captionBox(layout, style.zoom);
      const look = {
        fontFamily: style.fontFamily,
        scale: within(style.captionScale, MIN_CAPTION_SCALE, MAX_CAPTION_SCALE, 1),
        color: captionColor(style.captionColor),
      };
      drawCaption(ctx, style.topText, "top", box, { ...look, shift: within(style.topTextShift, 0, 1, 0) });
      drawCaption(ctx, style.bottomText, "bottom", box, {
        ...look,
        shift: within(style.bottomTextShift, 0, 1, 0),
      });
    }
  }

  /** Current canvas contents as tightly packed RGBA. */
  readPixels(): Uint8ClampedArray<ArrayBuffer> {
    const { data } = this.ctx.getImageData(0, 0, STICKER_SIZE, STICKER_SIZE);
    return data as Uint8ClampedArray<ArrayBuffer>;
  }
}
