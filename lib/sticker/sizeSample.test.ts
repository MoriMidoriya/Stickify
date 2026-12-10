import { describe, expect, it } from "vitest";
import { planSizeSample, sizeFromSample, type FrameSize } from "./sizeSample";

const CANVAS: FrameSize = { width: 512, height: 512 };

/** A clip whose first frame fills the canvas and whose later frames are all `rest`. */
function clip(frameCount: number, rest: FrameSize): FrameSize[] {
  return [CANVAS, ...Array.from({ length: frameCount - 1 }, () => rest)];
}

/** What the sample says the whole clip weighs when a frame costs `bytesOf(frame)`. */
function sized(frames: FrameSize[], sampleCount: number, bytesOf: (index: number) => number): number {
  return sizeFromSample(planSizeSample(frames, sampleCount), bytesOf);
}

describe("planSizeSample", () => {
  it("spreads the sample over the clip, first and last frame included", () => {
    const { indexes } = planSizeSample(clip(100, CANVAS), 12);
    expect(indexes).toHaveLength(12);
    expect(indexes[0]).toBe(0);
    expect(indexes[indexes.length - 1]).toBe(99);
    for (let i = 1; i < indexes.length; i++) {
      const gap = indexes[i] - indexes[i - 1];
      expect(gap).toBeGreaterThanOrEqual(8);
      expect(gap).toBeLessThanOrEqual(10);
    }
  });

  it("takes every frame of a short clip once", () => {
    expect(planSizeSample(clip(5, CANVAS), 12).indexes).toEqual([0, 1, 2, 3, 4]);
    expect(planSizeSample(clip(1, CANVAS), 12)).toEqual({ indexes: [0], scale: 0 });
  });

  it("never sizes a clip from its first frame alone", () => {
    expect(planSizeSample(clip(40, CANVAS), 1).indexes).toEqual([0, 39]);
  });
});

describe("sizeFromSample", () => {
  it("is exact when every frame is sampled", () => {
    const frames = clip(8, { width: 300, height: 200 });
    const bytes = [9000, 1200, 800, 1500, 700, 2100, 950, 1300];
    const total = bytes.reduce((sum, size) => sum + size, 0);
    expect(sized(frames, 12, (index) => bytes[index])).toBeCloseTo(total);
  });

  it("is exact for frames that all fill the canvas and cost the same", () => {
    expect(sized(clip(100, CANVAS), 12, () => 5000)).toBeCloseTo(100 * 5000);
  });

  it("doesn't size a picture with empty margins too small", () => {
    // "Fit with padding" on a 16:9 clip: the first frame is the whole canvas, margins
    // included, and the others are just the picture. Each costs about the same.
    const letterboxed = clip(100, { width: 512, height: 288 });
    expect(sized(letterboxed, 12, () => 5000)).toBeCloseTo(100 * 5000);

    // Zoomed out to 40%: the picture is a small part of the canvas.
    const small = clip(60, { width: 205, height: 205 });
    expect(sized(small, 12, () => 5000)).toBeCloseTo(60 * 5000);
  });

  it("counts the first frame once, whatever it costs", () => {
    const frames = clip(50, { width: 512, height: 288 });
    const cheapStart = sized(frames, 12, (index) => (index === 0 ? 100 : 4000));
    const dearStart = sized(frames, 12, (index) => (index === 0 ? 30_000 : 4000));
    expect(cheapStart).toBeCloseTo(100 + 49 * 4000);
    expect(dearStart).toBeCloseTo(30_000 + 49 * 4000);
  });

  it("scales the later frames by their area", () => {
    // Every other frame changes a small corner only; bytes follow the pixels.
    const frames: FrameSize[] = [CANVAS];
    for (let index = 1; index < 41; index++) {
      frames.push(index % 2 ? { width: 400, height: 400 } : { width: 100, height: 100 });
    }
    const bytesOf = (index: number) => (frames[index].width * frames[index].height) / 40;
    const total = frames.reduce((sum, _, index) => sum + bytesOf(index), 0);
    expect(sized(frames, 12, bytesOf)).toBeCloseTo(total);
  });

  it("is the first frame for a clip that is only one frame", () => {
    expect(sized([CANVAS], 12, () => 7000)).toBe(7000);
  });
});
