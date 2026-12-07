import { describe, expect, it } from "vitest";
import { LIBRARY_SOUND_PATTERN, libraryPageUrl, parseLibraryLink } from "./sounds";

describe("parseLibraryLink", () => {
  it("reads the slug from a sound's page link", () => {
    expect(parseLibraryLink("https://www.myinstants.com/en/instant/vine-boom-sound-70972/")).toBe(
      "vine-boom-sound-70972",
    );
    expect(parseLibraryLink("  https://www.myinstants.com/instant/bruh/  ")).toBe("bruh");
    expect(parseLibraryLink("https://myinstants.com/pt-br/instant/a_b-1")).toBe("a_b-1");
    expect(parseLibraryLink("https://www.myinstants.com/en/instant/x/?utm_source=copy&utm_medium=share")).toBe("x");
  });

  it("round-trips with libraryPageUrl", () => {
    expect(parseLibraryLink(libraryPageUrl("some-sound-12"))).toBe("some-sound-12");
  });

  it("rejects everything else", () => {
    expect(parseLibraryLink("https://www.myinstants.com/en/index/in/")).toBeNull();
    expect(parseLibraryLink("https://www.myinstants.com/en/search/?name=boom")).toBeNull();
    expect(parseLibraryLink("https://evil.example/en/instant/vine-boom/")).toBeNull();
    expect(parseLibraryLink("https://www.myinstants.com.evil.example/en/instant/vine-boom/")).toBeNull();
    expect(parseLibraryLink("https://x.com/user/status/1")).toBeNull();
    expect(parseLibraryLink("javascript:alert(1)")).toBeNull();
    expect(parseLibraryLink("vine boom")).toBeNull();
    expect(parseLibraryLink("https://www.myinstants.com/en/instant/..%2F..%2Fadmin/")).toBeNull();
  });
});

describe("LIBRARY_SOUND_PATTERN", () => {
  it("accepts MP3 files in the sounds folder", () => {
    expect(LIBRARY_SOUND_PATTERN.test("https://www.myinstants.com/media/sounds/vine-boom.mp3")).toBe(true);
    expect(LIBRARY_SOUND_PATTERN.test("https://www.myinstants.com/media/sounds/a%20b_(1).MP3")).toBe(true);
  });

  it("refuses other hosts, folders, schemes and tricks", () => {
    for (const url of [
      "http://www.myinstants.com/media/sounds/a.mp3",
      "https://myinstants.com.evil.example/media/sounds/a.mp3",
      "https://www.myinstants.com@evil.example/media/sounds/a.mp3",
      "https://www.myinstants.com/media/sounds/../../admin/a.mp3",
      "https://www.myinstants.com/media/sounds/a.mp3?x=1",
      "https://www.myinstants.com/media/sounds/a.mp3#x",
      "https://www.myinstants.com/media/images/a.mp3",
      "https://www.myinstants.com/media/sounds/a.exe",
      "https://www.myinstants.com/media/sounds/a\\b.mp3",
      "https://www.myinstants.com/media/sounds/..%2F..%2Fadmin%2Fa.mp3",
      "https://www.myinstants.com/media/sounds/a%5Cb.mp3",
    ]) {
      expect(LIBRARY_SOUND_PATTERN.test(url), url).toBe(false);
    }
  });
});
