import { describe, expect, it } from "vitest";
import type { SoundClip } from "@/lib/sound/types";
import { hasSound, projectReducer } from "./reducer";
import { INITIAL_PROJECT, type StickerProject } from "./types";

function clip(id: string, duration: number): SoundClip {
  return { id, name: id, origin: "file", blob: new Blob(["x"]), duration, peaks: new Float32Array(4) };
}

/** A 6-second trim of a video that has its own sound. */
function openVideo(): StickerProject {
  return projectReducer(INITIAL_PROJECT, {
    type: "open",
    animated: true,
    end: 6,
    hasAudio: true,
    layerId: "original",
  });
}

function openStill(): StickerProject {
  return projectReducer(INITIAL_PROJECT, {
    type: "open",
    animated: false,
    end: 0,
    hasAudio: false,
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
    project = projectReducer(project, { type: "open", animated: true, end: 5, hasAudio: false, layerId: "o" });
    expect(project.picture).toMatchObject({ fit: "crop", fps: 10, topText: "", start: 0, end: 5 });
    expect(project.clips).toEqual([]);
    expect(project.sound.layers).toEqual([]);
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
