import { describe, expect, it } from "vitest";
import type { SoundClip } from "@/lib/sound/types";
import { hasSound, projectReducer } from "./reducer";
import { INITIAL_PROJECT, type StickerProject } from "./types";

function clip(id: string, duration: number): SoundClip {
  return { id, name: id, origin: "file", blob: new Blob(["x"]), duration, peaks: new Float32Array(4) };
}

/** A 6-second trim of a video that has 30 seconds of its own sound. */
function openVideo(): StickerProject {
  return projectReducer(INITIAL_PROJECT, {
    type: "open",
    animated: true,
    end: 6,
    ownSoundSeconds: 30,
    layerId: "original",
  });
}

function openStill(): StickerProject {
  return projectReducer(INITIAL_PROJECT, {
    type: "open",
    animated: false,
    end: 0,
    ownSoundSeconds: 0,
    layerId: "unused",
  });
}

describe("open", () => {
  it("starts with the video's own sound switched on", () => {
    const project = openVideo();
    expect(project.sound.layers).toHaveLength(1);
    expect(project.sound.layers[0]).toMatchObject({ source: "original", muted: false, gain: 1 });
    expect(hasSound(project)).toBe(true);
  });

  it("has no sound for silent files", () => {
    expect(openStill().sound.layers).toEqual([]);
    expect(hasSound(openStill())).toBe(false);
  });

  it("keeps framing and frame rate, but clears captions, trim and added sounds", () => {
    let project = projectReducer(openVideo(), {
      type: "picture",
      patch: { fit: "crop", fps: 10, topText: "hello", start: 2, end: 4 },
    });
    project = projectReducer(project, { type: "addClip", clip: clip("a", 3), layerId: "l" });
    project = projectReducer(project, { type: "open", animated: true, end: 5, ownSoundSeconds: 0, layerId: "o" });
    expect(project.picture).toMatchObject({ fit: "crop", fps: 10, topText: "", start: 0, end: 5 });
    expect(project.clips).toEqual([]);
    expect(project.sound.layers).toEqual([]);
  });
});

describe("picture", () => {
  it("starts in the middle, unzoomed, with plain white captions", () => {
    expect(openVideo().picture).toMatchObject({
      zoom: 1,
      offsetX: 0,
      offsetY: 0,
      captionScale: 1,
      captionColor: "#ffffff",
      topTextShift: 0,
      bottomTextShift: 0,
    });
  });

  it("keeps zoom, caption size, colour and position in range", () => {
    const project = projectReducer(openVideo(), {
      type: "picture",
      patch: { zoom: 99, captionScale: 0, captionColor: "tomato", topTextShift: 4, bottomTextShift: -1 },
    });
    expect(project.picture).toMatchObject({
      zoom: 4,
      captionScale: 0.5,
      captionColor: "#ffffff",
      topTextShift: 1,
      bottomTextShift: 0,
    });
    const broken = projectReducer(openVideo(), {
      type: "picture",
      patch: { zoom: Number.NaN, offsetX: Number.NaN, captionScale: Number.NaN },
    });
    expect(broken.picture).toMatchObject({ zoom: 1, offsetX: 0, captionScale: 1 });
  });

  it("starts zoom and position over when the framing is switched", () => {
    let project = projectReducer(openVideo(), {
      type: "picture",
      patch: { zoom: 2, offsetX: 0.3, offsetY: -0.2 },
    });
    expect(project.picture).toMatchObject({ zoom: 2, offsetX: 0.3, offsetY: -0.2 });
    // Choosing the framing it already has changes nothing.
    project = projectReducer(project, { type: "picture", patch: { fit: "fit" } });
    expect(project.picture).toMatchObject({ zoom: 2, offsetX: 0.3, offsetY: -0.2 });
    project = projectReducer(project, { type: "picture", patch: { fit: "crop" } });
    expect(project.picture).toMatchObject({ fit: "crop", zoom: 1, offsetX: 0, offsetY: 0 });
  });

  it("gives a new file the middle of the picture again, keeping the caption style", () => {
    let project = projectReducer(openVideo(), {
      type: "picture",
      patch: { zoom: 2, offsetX: 0.3, captionScale: 1.4, captionColor: "#ffd400", topTextShift: 0.5 },
    });
    project = projectReducer(project, { type: "open", animated: false, end: 0, ownSoundSeconds: 0, layerId: "o" });
    expect(project.picture).toMatchObject({
      zoom: 1,
      offsetX: 0,
      offsetY: 0,
      topTextShift: 0,
      captionScale: 1.4,
      captionColor: "#ffd400",
    });
  });
});

describe("addClip", () => {
  it("adds the sound from its beginning, no longer than the picture", () => {
    const project = projectReducer(openVideo(), { type: "addClip", clip: clip("song", 180), layerId: "l" });
    expect(project.sound.layers).toHaveLength(2);
    expect(project.sound.layers[1]).toMatchObject({ source: "clip", clipId: "song", trimStart: 0, trimEnd: 6 });
  });

  it("replaces the sound added before, keeping the video's own", () => {
    let project = projectReducer(openVideo(), { type: "addClip", clip: clip("first", 2), layerId: "l1" });
    project = projectReducer(project, { type: "addClip", clip: clip("second", 2), layerId: "l2" });
    expect(project.clips.map((item) => item.id)).toEqual(["second"]);
    expect(project.sound.layers.map((layer) => layer.source)).toEqual(["original", "clip"]);
    expect(project.sound.layers[1].clipId).toBe("second");
  });

  it("gives a still image up to ten seconds", () => {
    const project = projectReducer(openStill(), { type: "addClip", clip: clip("song", 180), layerId: "l" });
    expect(project.sound.layers[0].trimEnd).toBe(10);
  });
});

describe("layer", () => {
  it("applies a change and keeps it within limits", () => {
    let project = projectReducer(openVideo(), { type: "addClip", clip: clip("a", 20), layerId: "l" });
    project = projectReducer(project, { type: "layer", id: "l", patch: { trimStart: 5, trimEnd: 19, gain: 5 } });
    expect(project.sound.layers[1]).toMatchObject({ trimStart: 5, trimEnd: 11, gain: 2 });
  });

  it("mutes the video's own sound", () => {
    const project = projectReducer(openVideo(), { type: "layer", id: "original", patch: { muted: true } });
    expect(hasSound(project)).toBe(false);
  });

  it("fades the video's own sound while it still follows the picture", () => {
    const project = projectReducer(openVideo(), {
      type: "layer",
      id: "original",
      patch: { fadeIn: 0.5, fadeOut: 9 },
    });
    expect(project.sound.layers[0]).toMatchObject({ fadeIn: 0.5, fadeOut: 2 });
    expect(project.sound.layers[0].custom).toBeUndefined();
  });

  it("lets another part of the video's sound play, starting late", () => {
    const project = projectReducer(openVideo(), {
      type: "layer",
      id: "original",
      patch: { custom: true, trimStart: 12, trimEnd: 15, offset: 1.5 },
    });
    expect(project.sound.layers[0]).toMatchObject({ custom: true, trimStart: 12, trimEnd: 15, offset: 1.5 });
  });

  it("keeps the chosen part of the video's sound inside the video and the sticker", () => {
    const project = projectReducer(openVideo(), {
      type: "layer",
      id: "original",
      patch: { custom: true, trimStart: 26, trimEnd: 99, offset: 50 },
    });
    const layer = project.sound.layers[0];
    // The video has 30 s of sound and the sticker is 6 s long.
    expect(layer).toMatchObject({ trimStart: 26, trimEnd: 30 });
    expect(layer.offset).toBeLessThan(6);
  });

  it("goes back to following the picture", () => {
    let project = projectReducer(openVideo(), {
      type: "layer",
      id: "original",
      patch: { custom: true, trimStart: 12, trimEnd: 15, offset: 1.5 },
    });
    project = projectReducer(project, { type: "layer", id: "original", patch: { custom: false } });
    expect(project.sound.layers[0].custom).toBe(false);
  });
});

describe("picture", () => {
  it("shortens an added sound when the trim shrinks", () => {
    let project = projectReducer(openVideo(), { type: "addClip", clip: clip("a", 20), layerId: "l" });
    project = projectReducer(project, { type: "picture", patch: { start: 1, end: 3 } });
    expect(project.sound.layers[1]).toMatchObject({ trimStart: 0, trimEnd: 2 });
  });

  it("lets a sound that filled the sticker grow with the trim", () => {
    let project = projectReducer(openVideo(), { type: "addClip", clip: clip("a", 20), layerId: "l" });
    project = projectReducer(project, { type: "picture", patch: { end: 9 } });
    expect(project.sound.layers[1].trimEnd).toBe(9);
  });

  it("leaves a deliberately short sound alone when the trim grows", () => {
    let project = projectReducer(openVideo(), { type: "addClip", clip: clip("a", 20), layerId: "l" });
    project = projectReducer(project, { type: "layer", id: "l", patch: { trimEnd: 2 } });
    project = projectReducer(project, { type: "picture", patch: { end: 9 } });
    expect(project.sound.layers[1].trimEnd).toBe(2);
  });

  it("leaves a hand-picked part of the video's sound where it is when the trim moves", () => {
    let project = projectReducer(openVideo(), {
      type: "layer",
      id: "original",
      patch: { custom: true, trimStart: 12, trimEnd: 15, offset: 1 },
    });
    project = projectReducer(project, { type: "picture", patch: { start: 2, end: 7 } });
    expect(project.sound.layers[0]).toMatchObject({ trimStart: 12, trimEnd: 15, offset: 1 });
  });

  it("shortens a hand-picked part of the video's sound when the trim shrinks", () => {
    let project = projectReducer(openVideo(), {
      type: "layer",
      id: "original",
      patch: { custom: true, trimStart: 12, trimEnd: 17 },
    });
    project = projectReducer(project, { type: "picture", patch: { start: 0, end: 2 } });
    expect(project.sound.layers[0]).toMatchObject({ trimStart: 12, trimEnd: 14 });
  });

  it("remembers the fades of the video's own sound while the trim is short", () => {
    let project = projectReducer(openVideo(), {
      type: "layer",
      id: "original",
      patch: { fadeIn: 2, fadeOut: 2 },
    });
    // They are played shorter while they don't fit (see placeLayer), and are back when it grows again.
    project = projectReducer(project, { type: "picture", patch: { start: 0, end: 1 } });
    expect(project.sound.layers[0]).toMatchObject({ fadeIn: 2, fadeOut: 2 });
    project = projectReducer(project, { type: "picture", patch: { start: 0, end: 6 } });
    expect(project.sound.layers[0]).toMatchObject({ fadeIn: 2, fadeOut: 2 });
  });

  it("doesn't touch the sound for changes that aren't about time", () => {
    const before = projectReducer(openVideo(), { type: "addClip", clip: clip("a", 20), layerId: "l" });
    const after = projectReducer(before, { type: "picture", patch: { topText: "hi" } });
    expect(after.sound).toBe(before.sound);
  });
});

describe("removeLayer", () => {
  it("removes an added sound together with its file", () => {
    let project = projectReducer(openVideo(), { type: "addClip", clip: clip("a", 2), layerId: "l" });
    project = projectReducer(project, { type: "removeLayer", id: "l" });
    expect(project.clips).toEqual([]);
    expect(project.sound.layers.map((layer) => layer.source)).toEqual(["original"]);
  });

  it("never removes the video's own sound", () => {
    const project = projectReducer(openVideo(), { type: "removeLayer", id: "original" });
    expect(project.sound.layers).toHaveLength(1);
  });
});

describe("evenLoudness", () => {
  it("is a plain switch", () => {
    expect(projectReducer(openVideo(), { type: "evenLoudness", value: true }).sound.evenLoudness).toBe(true);
  });
});
