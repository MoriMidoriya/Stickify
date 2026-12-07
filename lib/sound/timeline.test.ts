import { describe, expect, it } from "vitest";
import {
  MAX_FADE_SECONDS,
  MAX_GAIN,
  STILL_SOUND_MAX_SECONDS,
  clampLayer,
  defaultClipLayer,
  envelope,
  exceedsWhatsApp,
  isAudible,
  layerLength,
  originalLayer,
  placeLayer,
  resolveLayer,
  stickerLength,
  type PictureSpan,
} from "./timeline";
import type { SoundLayer } from "./types";

const video: PictureSpan = { animated: true, start: 2, end: 6 };
const still: PictureSpan = { animated: false, start: 0, end: 0 };

function clip(patch: Partial<SoundLayer> = {}): SoundLayer {
  return {
    id: "a",
    source: "clip",
    clipId: "c",
    offset: 0,
    trimStart: 0,
    trimEnd: 3,
    gain: 1,
    fadeIn: 0,
    fadeOut: 0,
    muted: false,
    ...patch,
  };
}

describe("stickerLength", () => {
  it("is the picture trim for a moving sticker, whatever the sound", () => {
    expect(stickerLength(video, [])).toBe(4);
    expect(stickerLength(video, [clip({ trimEnd: 9 })])).toBe(4);
  });

  it("is the end of the sound for a still image", () => {
    expect(stickerLength(still, [clip({ offset: 1, trimStart: 2, trimEnd: 4.5 })])).toBeCloseTo(3.5);
  });

  it("is zero for a still image with no audible sound", () => {
    expect(stickerLength(still, [])).toBe(0);
    expect(stickerLength(still, [clip({ muted: true })])).toBe(0);
    expect(stickerLength(still, [originalLayer("o")])).toBe(0);
  });

  it("never exceeds the still limit", () => {
    expect(stickerLength(still, [clip({ trimEnd: 40 })])).toBe(STILL_SOUND_MAX_SECONDS);
  });
});

describe("resolveLayer", () => {
  it("makes the original sound follow the picture trim", () => {
    const resolved = resolveLayer(originalLayer("o"), video);
    expect(resolved).toMatchObject({ offset: 0, trimStart: 2, trimEnd: 6 });
    expect(layerLength(resolved)).toBe(4);
  });

  it("leaves added sounds alone", () => {
    const layer = clip({ offset: 1 });
    expect(resolveLayer(layer, video)).toBe(layer);
  });
});

describe("clampLayer", () => {
  it("keeps the trim inside the sound", () => {
    const layer = clampLayer(clip({ trimStart: -4, trimEnd: 99 }), 2.5, video);
    expect(layer.trimStart).toBe(0);
    expect(layer.trimEnd).toBe(2.5);
  });

  it("never lets an added sound outlast a moving picture", () => {
    const layer = clampLayer(clip({ trimStart: 10, trimEnd: 30 }), 60, video);
    expect(layer.trimStart).toBe(10);
    expect(layer.trimEnd).toBe(14);
  });

  it("allows up to the still limit on a still image", () => {
    const layer = clampLayer(clip({ trimStart: 0, trimEnd: 30 }), 60, still);
    expect(layerLength(layer)).toBe(STILL_SOUND_MAX_SECONDS);
    expect(layer.offset).toBe(0);
  });

  it("keeps the start position inside the sticker", () => {
    expect(clampLayer(clip({ offset: 99 }), 10, video).offset).toBeLessThan(4);
    expect(clampLayer(clip({ offset: -3 }), 10, video).offset).toBe(0);
  });

  it("limits volume and fades", () => {
    const layer = clampLayer(clip({ gain: 9, fadeIn: 5, fadeOut: 5, trimEnd: 3 }), 10, video);
    expect(layer.gain).toBe(MAX_GAIN);
    expect(layer.fadeIn).toBe(MAX_FADE_SECONDS);
    expect(layer.fadeIn + layer.fadeOut).toBeLessThanOrEqual(layerLength(layer));
  });

  it("copes with a sound shorter than the minimum selection", () => {
    const layer = clampLayer(clip({ trimEnd: 3 }), 0.04, video);
    expect(layer.trimStart).toBe(0);
    expect(layer.trimEnd).toBe(0.04);
  });

  it("survives NaN from a broken input", () => {
    const layer = clampLayer(clip({ offset: Number.NaN, gain: Number.NaN }), 10, video);
    expect(layer.offset).toBe(0);
    expect(layer.gain).toBe(0);
  });
});

describe("defaultClipLayer", () => {
  it("uses the whole of a short sound", () => {
    expect(defaultClipLayer("l", "c", 1.2, video)).toMatchObject({ trimStart: 0, trimEnd: 1.2, offset: 0 });
  });

  it("uses the first part of a long sound", () => {
    expect(defaultClipLayer("l", "c", 180, video).trimEnd).toBe(4);
    expect(defaultClipLayer("l", "c", 180, still).trimEnd).toBe(STILL_SOUND_MAX_SECONDS);
  });
});

describe("placeLayer", () => {
  it("returns null for anything that can't be heard", () => {
    expect(placeLayer(clip({ muted: true }), 4)).toBeNull();
    expect(placeLayer(clip({ gain: 0 }), 4)).toBeNull();
    expect(placeLayer(clip({ offset: 4 }), 4)).toBeNull();
    expect(placeLayer(clip(), 0)).toBeNull();
    expect(isAudible(clip({ trimEnd: 0 }))).toBe(false);
  });

  it("cuts what would run past the end of the sticker", () => {
    const placement = placeLayer(clip({ offset: 3, trimStart: 1, trimEnd: 4 }), 4);
    expect(placement).toMatchObject({ at: 3, sourceStart: 1, length: 1 });
  });

  it("shrinks fades that no longer fit", () => {
    const placement = placeLayer(clip({ offset: 3, fadeIn: 1, fadeOut: 1 }), 4);
    expect(placement?.fadeIn).toBeCloseTo(0.5);
    expect(placement?.fadeOut).toBeCloseTo(0.5);
  });
});

describe("envelope", () => {
  it("is flat without fades", () => {
    const placement = placeLayer(clip({ gain: 0.5 }), 4);
    expect(envelope(placement!)).toEqual([
      { time: 0, value: 0.5 },
      { time: 3, value: 0.5 },
    ]);
  });

  it("ramps up and down with fades", () => {
    const placement = placeLayer(clip({ offset: 1, fadeIn: 0.5, fadeOut: 1 }), 10);
    expect(envelope(placement!)).toEqual([
      { time: 1, value: 0 },
      { time: 1.5, value: 1 },
      { time: 3, value: 1 },
      { time: 4, value: 0 },
    ]);
  });

  it("never goes backwards in time when the fades meet", () => {
    const placement = placeLayer(clip({ trimEnd: 1, fadeIn: 0.5, fadeOut: 0.5 }), 10);
    const times = envelope(placement!).map((point) => point.time);
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(new Set(times).size).toBe(times.length);
  });
});

describe("exceedsWhatsApp", () => {
  it("flags sounds longer than WhatsApp keeps", () => {
    expect(exceedsWhatsApp(5)).toBe(false);
    expect(exceedsWhatsApp(5.2)).toBe(true);
  });
});
