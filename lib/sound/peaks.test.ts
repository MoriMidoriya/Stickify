import { describe, expect, it } from "vitest";
import {
  PEAK_CEILING,
  TARGET_RMS,
  applyGain,
  computePeaks,
  fadeEdges,
  loudnessGain,
  measureLevel,
  softLimit,
} from "./peaks";

function sine(length: number, amplitude: number, period = 32): Float32Array {
  return Float32Array.from({ length }, (_, i) => amplitude * Math.sin((2 * Math.PI * i) / period));
}

describe("computePeaks", () => {
  it("reports the loudest sample of each slice", () => {
    const samples = new Float32Array([0, 0.2, -0.9, 0.1, 0.3, -0.4, 0, 0]);
    expect(Array.from(computePeaks([samples], 4))).toEqual(
      [0.2, 0.9, 0.4, 0].map((value) => Math.fround(value)),
    );
  });

  it("takes the louder of two channels", () => {
    const left = new Float32Array([0.1, 0.1, 0.1, 0.1]);
    const right = new Float32Array([0, 0.7, 0, 0]);
    expect(computePeaks([left, right], 2)[0]).toBeCloseTo(0.7);
    expect(computePeaks([left, right], 2)[1]).toBeCloseTo(0.1);
  });

  it("handles more slices than samples, and no samples at all", () => {
    expect(computePeaks([new Float32Array([0.5, 0.25])], 4)).toHaveLength(4);
    expect(Array.from(computePeaks([], 3))).toEqual([0, 0, 0]);
    expect(computePeaks([new Float32Array(8)], 0)).toHaveLength(0);
  });

  it("caps clipped audio at 1", () => {
    expect(computePeaks([new Float32Array([1.8])], 1)[0]).toBe(1);
  });
});

describe("measureLevel", () => {
  it("finds the peak and the average of a sine wave", () => {
    const level = measureLevel([sine(3200, 0.5)]);
    expect(level.peak).toBeCloseTo(0.5, 2);
    expect(level.rms).toBeCloseTo(0.5 / Math.SQRT2, 1);
  });

  it("ignores silence when averaging", () => {
    const spoken = sine(3200, 0.5);
    const withPause = new Float32Array(6400);
    withPause.set(spoken);
    expect(measureLevel([withPause]).rms).toBeCloseTo(measureLevel([spoken]).rms, 5);
  });

  it("reports zero for silence", () => {
    expect(measureLevel([new Float32Array(100)])).toEqual({ peak: 0, rms: 0 });
  });
});

describe("loudnessGain", () => {
  it("boosts quiet audio towards the target", () => {
    const quiet = [sine(3200, 0.05)];
    applyGain(quiet, loudnessGain(measureLevel(quiet)));
    expect(measureLevel(quiet).rms).toBeCloseTo(TARGET_RMS, 2);
  });

  it("turns loud audio down", () => {
    expect(loudnessGain({ peak: 1, rms: 0.6 })).toBeLessThan(1);
  });

  it("never pushes the loudest moment past the ceiling", () => {
    // Mostly quiet with one loud spike: the spike decides.
    const gain = loudnessGain({ peak: 0.8, rms: 0.01 });
    expect(0.8 * gain).toBeLessThanOrEqual(PEAK_CEILING + 1e-9);
  });

  it("leaves silence alone and limits the boost", () => {
    expect(loudnessGain({ peak: 0, rms: 0 })).toBe(1);
    expect(loudnessGain({ peak: 0.0001, rms: 0.0001 })).toBe(8);
  });
});

describe("softLimit", () => {
  it("leaves normal levels untouched", () => {
    const samples = sine(64, 0.7);
    const before = Float32Array.from(samples);
    softLimit([samples]);
    expect(Array.from(samples)).toEqual(Array.from(before));
  });

  it("keeps over-loud audio inside the range, preserving its sign and order", () => {
    const samples = new Float32Array([1.5, -3, 0.9, 0.95]);
    softLimit([samples]);
    expect(Math.max(...samples.map(Math.abs))).toBeLessThanOrEqual(1);
    expect(samples[0]).toBeGreaterThan(0);
    expect(samples[1]).toBeLessThan(0);
    expect(samples[3]).toBeGreaterThan(samples[2]);
  });
});

describe("fadeEdges", () => {
  it("starts and ends at silence without touching the middle", () => {
    const samples = new Float32Array(1000).fill(1);
    fadeEdges([samples], 10_000, 0.01);
    expect(samples[0]).toBe(0);
    expect(samples[999]).toBe(0);
    expect(samples[50]).toBeCloseTo(0.5);
    expect(samples[500]).toBe(1);
  });

  it("copes with audio shorter than the fade", () => {
    const samples = new Float32Array(4).fill(1);
    fadeEdges([samples], 48_000, 0.01);
    expect(samples[0]).toBe(0);
    expect(samples[3]).toBe(0);
  });
});
