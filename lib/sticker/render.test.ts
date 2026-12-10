import { describe, expect, it } from "vitest";
import {
  MAX_ZOOM,
  MIN_ZOOM,
  STICKER_MARGIN,
  STICKER_SIZE,
  captionBox,
  captionColor,
  captionOutline,
  clampFraming,
  computeLayout,
  cutOff,
  offsetLimits,
} from "./render";

const SAFE = STICKER_SIZE - STICKER_MARGIN * 2;

describe("computeLayout, as placed automatically", () => {
  it("fits a wide picture inside the margin", () => {
    expect(computeLayout(1920, 1080, { fit: "fit" })).toEqual({
      sx: 0,
      sy: 0,
      sw: 1920,
      sh: 1080,
      dx: 16,
      dy: 121,
      dw: 480,
      dh: 270,
    });
  });

  it("crops the middle square of a wide picture", () => {
    expect(computeLayout(1920, 1080, { fit: "crop" })).toEqual({
      sx: 420,
      sy: 0,
      sw: 1080,
      sh: 1080,
      dx: 0,
      dy: 0,
      dw: 512,
      dh: 512,
    });
  });

  it("is the same whether zoom and position are left out or spelled out", () => {
    for (const fit of ["fit", "crop"] as const) {
      for (const [width, height] of [
        [1920, 1080],
        [300, 900],
        [512, 512],
        [7, 3],
      ]) {
        expect(computeLayout(width, height, { fit, zoom: 1, offsetX: 0, offsetY: 0 })).toEqual(
          computeLayout(width, height, { fit }),
        );
      }
    }
  });
});

describe("offsetLimits", () => {
  it("lets a cropped picture move only along its longer side", () => {
    const limits = offsetLimits(1920, 1080, { fit: "crop" });
    // 1080 rows fill 512, so the picture is about 910 wide: 199 spare on each side.
    expect(limits.x).toBeCloseTo((910.2 - 512) / 2 / 512, 3);
    expect(limits.y).toBe(0);
  });

  it("lets a fitted picture move up to the sticker's edge", () => {
    const limits = offsetLimits(1920, 1080, { fit: "fit" });
    expect(limits.x).toBeCloseTo(STICKER_MARGIN / STICKER_SIZE);
    expect(limits.y).toBeCloseTo((512 - 270) / 2 / 512);
  });

  it("gives more room the further the picture is zoomed in", () => {
    const near = offsetLimits(800, 800, { fit: "crop", zoom: 2 });
    const far = offsetLimits(800, 800, { fit: "crop", zoom: 4 });
    expect(near).toEqual({ x: 0.5, y: 0.5 });
    expect(far).toEqual({ x: 1.5, y: 1.5 });
  });
});

describe("cutOff", () => {
  it("is nothing while the whole picture shows", () => {
    expect(cutOff(1920, 1080, { fit: "fit" })).toEqual({ x: false, y: false });
    expect(cutOff(1920, 1080, { fit: "fit", zoom: 0.5 })).toEqual({ x: false, y: false });
    expect(cutOff(512, 512, { fit: "crop" })).toEqual({ x: false, y: false });
  });

  it("is the longer side of a cropped picture", () => {
    expect(cutOff(1920, 1080, { fit: "crop" })).toEqual({ x: true, y: false });
    expect(cutOff(1080, 1920, { fit: "crop" })).toEqual({ x: false, y: true });
  });

  it("is both ways once it is zoomed in far enough", () => {
    expect(cutOff(1920, 1080, { fit: "fit", zoom: 1.5 })).toEqual({ x: true, y: false });
    expect(cutOff(1920, 1080, { fit: "fit", zoom: 2 })).toEqual({ x: true, y: true });
  });
});

describe("clampFraming", () => {
  it("fills in what is missing", () => {
    expect(clampFraming(640, 480, { fit: "fit" })).toEqual({ fit: "fit", zoom: 1, offsetX: 0, offsetY: 0 });
  });

  it("keeps zoom and position inside what the picture allows", () => {
    expect(clampFraming(640, 480, { fit: "crop", zoom: 99 }).zoom).toBe(MAX_ZOOM);
    expect(clampFraming(640, 480, { fit: "crop", zoom: 0 }).zoom).toBe(MIN_ZOOM);
    const framing = clampFraming(800, 800, { fit: "crop", zoom: 2, offsetX: 9, offsetY: -9 });
    expect(framing).toMatchObject({ offsetX: 0.5, offsetY: -0.5 });
  });

  it("survives numbers that aren't numbers", () => {
    const framing = clampFraming(640, 480, { fit: "fit", zoom: Number.NaN, offsetX: Number.NaN });
    expect(framing).toEqual({ fit: "fit", zoom: 1, offsetX: 0, offsetY: 0 });
  });
});

describe("computeLayout, zoomed and moved", () => {
  it("shows the middle half of a square picture at 2x", () => {
    const layout = computeLayout(800, 800, { fit: "crop", zoom: 2 });
    expect(layout).toMatchObject({ dx: 0, dy: 0, dw: 512, dh: 512 });
    expect(layout.sx).toBeCloseTo(200);
    expect(layout.sy).toBeCloseTo(200);
    expect(layout.sw).toBeCloseTo(400);
    expect(layout.sh).toBeCloseTo(400);
  });

  it("shows the picture's left edge when it is moved fully to the right", () => {
    const layout = computeLayout(800, 800, { fit: "crop", zoom: 2, offsetX: 0.5 });
    expect(layout.sx).toBeCloseTo(0);
    expect(layout.sw).toBeCloseTo(400);
    expect(layout).toMatchObject({ dx: 0, dw: 512 });
  });

  it("moves the crop of a wide picture sideways", () => {
    const { x } = offsetLimits(1920, 1080, { fit: "crop" });
    const left = computeLayout(1920, 1080, { fit: "crop", offsetX: x });
    const right = computeLayout(1920, 1080, { fit: "crop", offsetX: -x });
    expect(left.sx).toBeCloseTo(0, 0);
    expect(right.sx + right.sw).toBeCloseTo(1920, 0);
    expect(left.sw).toBeCloseTo(1080, 0);
    expect(left).toMatchObject({ dx: 0, dy: 0, dw: 512, dh: 512 });
  });

  it("draws a shrunk picture whole, in the middle", () => {
    const layout = computeLayout(800, 800, { fit: "crop", zoom: 0.5 });
    expect(layout).toMatchObject({ sx: 0, sy: 0, sw: 800, sh: 800, dx: 128, dy: 128, dw: 256, dh: 256 });
  });

  it("keeps a shrunk picture whole when it is pushed into a corner", () => {
    const layout = computeLayout(800, 800, { fit: "crop", zoom: 0.5, offsetX: 9, offsetY: 9 });
    expect(layout).toMatchObject({ sx: 0, sy: 0, sw: 800, sh: 800, dx: 256, dy: 256, dw: 256, dh: 256 });
  });

  it("never draws outside the sticker or reads outside the picture", () => {
    const sizes = [
      [1920, 1080],
      [300, 900],
      [512, 512],
      [33, 1000],
      [5, 5],
    ];
    for (const [width, height] of sizes) {
      for (const fit of ["fit", "crop"] as const) {
        for (const zoom of [0.4, 0.7, 1, 1.3, 2.5, 4]) {
          for (const offset of [-2, -0.3, 0, 0.11, 2]) {
            const layout = computeLayout(width, height, { fit, zoom, offsetX: offset, offsetY: -offset });
            const where = `${width}x${height} ${fit} zoom ${zoom} offset ${offset}`;
            expect(layout.dx, where).toBeGreaterThanOrEqual(0);
            expect(layout.dy, where).toBeGreaterThanOrEqual(0);
            expect(layout.dx + layout.dw, where).toBeLessThanOrEqual(STICKER_SIZE);
            expect(layout.dy + layout.dh, where).toBeLessThanOrEqual(STICKER_SIZE);
            expect(layout.dw, where).toBeGreaterThanOrEqual(2);
            expect(layout.dh, where).toBeGreaterThanOrEqual(2);
            expect(layout.sx, where).toBeGreaterThanOrEqual(0);
            expect(layout.sy, where).toBeGreaterThanOrEqual(0);
            expect(layout.sw, where).toBeGreaterThan(0);
            expect(layout.sh, where).toBeGreaterThan(0);
            expect(layout.sx + layout.sw, where).toBeLessThanOrEqual(width + 1e-6);
            expect(layout.sy + layout.sh, where).toBeLessThanOrEqual(height + 1e-6);
          }
        }
      }
    }
  });

  it("keeps the picture's proportions", () => {
    for (const zoom of [0.5, 1.5, 3]) {
      const layout = computeLayout(1920, 1080, { fit: "fit", zoom, offsetX: 0.1, offsetY: -0.05 });
      const across = layout.dw / layout.sw;
      const down = layout.dh / layout.sh;
      expect(Math.abs(across - down) / across).toBeLessThan(0.02);
    }
  });
});

describe("captionBox", () => {
  it("is the picture when it sits inside the margin", () => {
    const layout = computeLayout(1920, 1080, { fit: "fit" });
    expect(captionBox(layout, 1)).toEqual({ x: 16, y: 121, w: 480, h: 270 });
  });

  it("stays out of the margin on a picture that fills the sticker", () => {
    const layout = computeLayout(800, 800, { fit: "crop" });
    expect(captionBox(layout, undefined)).toEqual({ x: 16, y: 16, w: SAFE, h: SAFE });
  });

  it("is the whole sticker, less its margin, around a shrunk picture", () => {
    const layout = computeLayout(1920, 1080, { fit: "fit", zoom: 0.5 });
    expect(captionBox(layout, 0.5)).toEqual({ x: 16, y: 16, w: SAFE, h: SAFE });
  });
});

describe("caption colours", () => {
  it("accepts #rrggbb and nothing else", () => {
    expect(captionColor("#FFCC00")).toBe("#ffcc00");
    expect(captionColor("red")).toBe("#ffffff");
    expect(captionColor("#fff")).toBe("#ffffff");
    expect(captionColor(undefined)).toBe("#ffffff");
  });

  it("outlines light text in black and dark text in white", () => {
    expect(captionOutline("#ffffff")).toBe("#000000");
    expect(captionOutline("#ffd400")).toBe("#000000");
    expect(captionOutline("#000000")).toBe("#ffffff");
    expect(captionOutline("#1d3fbf")).toBe("#ffffff");
  });
});
