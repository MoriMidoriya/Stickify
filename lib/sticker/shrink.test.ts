import { describe, expect, it } from "vitest";
import {
  LOWEST_USUAL_QUALITY,
  expectedBytes,
  nextFrameRate,
  shrunkFrameRates,
  type SizeAnchor,
} from "./shrink";

describe("shrunkFrameRates", () => {
  it("starts at the lowest frame rate of the editor and only goes down", () => {
    const rates = shrunkFrameRates(10);
    expect(rates[0]).toBe(10);
    expect(rates.length).toBeGreaterThan(1);
    for (let index = 1; index < rates.length; index++) {
      expect(rates[index]).toBeLessThan(rates[index - 1]);
    }
  });

  it("never offers a frame rate above the one it starts from", () => {
    expect(shrunkFrameRates(6)).toEqual([6, 5, 4]);
    expect(shrunkFrameRates(4)).toEqual([4]);
    expect(shrunkFrameRates(1)).toEqual([1]);
  });

  it("keeps a slideshow out of it", () => {
    expect(Math.min(...shrunkFrameRates(15))).toBeGreaterThanOrEqual(4);
  });
});

describe("expectedBytes", () => {
  const anchor: SizeAnchor = { bytes: 900_000, fps: 10 };

  it("scales with the number of frames", () => {
    expect(expectedBytes(anchor, 5)).toBe(450_000);
    expect(expectedBytes(anchor, 8)).toBeCloseTo(720_000);
  });

  it("doesn't grow when the frame rate asked for is above what the clip has", () => {
    // A 10 fps GIF read at "15 fps" still has 10 frames a second.
    expect(expectedBytes(anchor, 15)).toBe(900_000);
    expect(expectedBytes(anchor, 10)).toBe(900_000);
  });

  it("falls back to the measured size when the frame rate is unknown", () => {
    expect(expectedBytes({ bytes: 1234, fps: 0 }, 5)).toBe(1234);
  });
});

describe("nextFrameRate", () => {
  const rates = [10, 8, 6, 5, 4];
  const budget = 480_000;

  it("stays at the first frame rate when the clip fits there", () => {
    expect(nextFrameRate(rates, 0, { bytes: 470_000, fps: 10 }, budget)).toBe(0);
  });

  it("jumps straight to the first frame rate that is expected to fit", () => {
    // 700 KB at 10 fps: 560 at 8, 420 at 6.
    expect(nextFrameRate(rates, 0, { bytes: 700_000, fps: 10 }, budget)).toBe(2);
    // 900 KB at 10 fps: 540 at 6, 450 at 5.
    expect(nextFrameRate(rates, 0, { bytes: 900_000, fps: 10 }, budget)).toBe(3);
  });

  it("measures from the frame rate the clip was read at, not the first in the list", () => {
    // Read at 15 fps and far too big there, but two thirds of it fits at 10.
    expect(nextFrameRate(rates, 0, { bytes: 690_000, fps: 15 }, budget)).toBe(0);
    expect(nextFrameRate(rates, 0, { bytes: 1_000_000, fps: 15 }, budget)).toBe(2);
  });

  it("ends on the last frame rate even when nothing is expected to fit", () => {
    expect(nextFrameRate(rates, 0, { bytes: 5_000_000, fps: 10 }, budget)).toBe(rates.length - 1);
  });

  it("only looks at the frame rates that are left", () => {
    const anchor: SizeAnchor = { bytes: 470_000, fps: 6 };
    expect(nextFrameRate(rates, 3, anchor, budget)).toBe(3);
    expect(nextFrameRate(rates, rates.length - 1, anchor, budget)).toBe(rates.length - 1);
    expect(nextFrameRate(rates, rates.length, anchor, budget)).toBe(-1);
  });

  it("walks down one step at a time after a prediction turned out too hopeful", () => {
    // Expected to fit at 6 fps, but it measured 500 KB there: the next try is 5 fps.
    const first = nextFrameRate(rates, 0, { bytes: 780_000, fps: 10 }, budget);
    expect(first).toBe(2);
    expect(nextFrameRate(rates, first + 1, { bytes: 500_000, fps: 6 }, budget)).toBe(3);
  });

  it("gives nothing for an empty list", () => {
    expect(nextFrameRate([], 0, { bytes: 1, fps: 10 }, budget)).toBe(-1);
  });
});

describe("LOWEST_USUAL_QUALITY", () => {
  it("leaves room below it for the last resort", () => {
    expect(LOWEST_USUAL_QUALITY).toBeGreaterThan(0);
    expect(LOWEST_USUAL_QUALITY).toBeLessThan(40);
  });
});
