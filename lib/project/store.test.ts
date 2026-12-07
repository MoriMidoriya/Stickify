import { describe, expect, it } from "vitest";
import { oldestRemovable, projectsToPrune, type ProjectRecord } from "./store";
import { INITIAL_PICTURE } from "./types";

function record(id: string, updatedAt: number, finished = true): ProjectRecord {
  return {
    id,
    name: id,
    createdAt: updatedAt,
    updatedAt,
    animated: true,
    picture: INITIAL_PICTURE,
    sound: { layers: [], evenLoudness: false },
    clips: [],
    source: { name: `${id}.mp4`, type: "video/mp4", size: 1, stored: true },
    finished,
    hasSound: false,
  };
}

describe("projectsToPrune", () => {
  it("keeps the most recent finished projects up to the limit", () => {
    const records = [record("a", 1), record("b", 2), record("c", 3), record("d", 4)];
    expect(projectsToPrune(records, new Set(), 2).sort()).toEqual(["a", "b"]);
  });

  it("removes nothing while under the limit", () => {
    expect(projectsToPrune([record("a", 1), record("b", 2)], new Set(), 20)).toEqual([]);
  });

  it("removes unfinished drafts, however recent", () => {
    const records = [record("draft", 99, false), record("a", 1)];
    expect(projectsToPrune(records, new Set(), 20)).toEqual(["draft"]);
  });

  it("never removes the open project or projects in the pack, and doesn't count them", () => {
    const records = [
      record("open-draft", 9, false),
      record("in-pack", 1),
      record("a", 2),
      record("b", 3),
      record("c", 4),
    ];
    const keep = new Set(["open-draft", "in-pack"]);
    expect(projectsToPrune(records, keep, 2)).toEqual(["a"]);
  });
});

describe("oldestRemovable", () => {
  it("picks the least recently used project that may go", () => {
    const records = [record("a", 5), record("b", 1), record("c", 3)];
    expect(oldestRemovable(records, new Set())).toBe("b");
    expect(oldestRemovable(records, new Set(["b"]))).toBe("c");
  });

  it("returns null when everything must stay", () => {
    expect(oldestRemovable([record("a", 1)], new Set(["a"]))).toBeNull();
    expect(oldestRemovable([], new Set())).toBeNull();
  });
});
