import { describe, expect, it } from "vitest";
import { isAudioFile, sniffFormat } from "./sniff";

function bytes(...parts: Array<string | number[]>): Uint8Array {
  const out: number[] = [];
  for (const part of parts) {
    if (typeof part === "string") out.push(...Array.from(part, (char) => char.charCodeAt(0)));
    else out.push(...part);
  }
  while (out.length < 16) out.push(0);
  return Uint8Array.from(out);
}

describe("isAudioFile", () => {
  it("trusts an audio MIME type", () => {
    expect(isAudioFile(bytes(), "audio/mpeg", "x")).toBe(true);
    expect(isAudioFile(bytes([0x1a, 0x45, 0xdf, 0xa3]), "audio/webm;codecs=opus", "voice")).toBe(true);
  });

  it("never claims a file declared as video or image", () => {
    expect(isAudioFile(bytes("ID3"), "video/mp4", "clip.mp3")).toBe(false);
    expect(isAudioFile(bytes(), "image/gif", "a.gif")).toBe(false);
  });

  it("recognises audio by extension when there is no type", () => {
    expect(isAudioFile(bytes(), "", "Vine Boom.MP3")).toBe(true);
    expect(isAudioFile(bytes(), "", "voice.m4a")).toBe(true);
    expect(isAudioFile(bytes(), "application/octet-stream", "a.wav?x=1")).toBe(true);
    expect(isAudioFile(bytes(), "", "clip.mp4")).toBe(false);
  });

  it("recognises audio by its first bytes", () => {
    expect(isAudioFile(bytes("ID3", [4, 0, 0]), "", "download")).toBe(true);
    expect(isAudioFile(bytes("OggS"), "", "download")).toBe(true);
    expect(isAudioFile(bytes("fLaC"), "", "download")).toBe(true);
    expect(isAudioFile(bytes("RIFF", [0, 0, 0, 0], "WAVE"), "", "download")).toBe(true);
    expect(isAudioFile(bytes([0, 0, 0, 0x20], "ftypM4A "), "", "download")).toBe(true);
    expect(isAudioFile(bytes([0xff, 0xfb, 0x90, 0x64]), "", "download")).toBe(true); // MP3 frame
    expect(isAudioFile(bytes([0xff, 0xf1, 0x50, 0x80]), "", "download")).toBe(true); // ADTS AAC
  });

  it("doesn't mistake pictures and videos for audio", () => {
    expect(isAudioFile(bytes([0xff, 0xd8, 0xff, 0xe0]), "", "download")).toBe(false); // JPEG
    expect(isAudioFile(bytes("GIF89a"), "", "download")).toBe(false);
    expect(isAudioFile(bytes("RIFF", [0, 0, 0, 0], "WEBP"), "", "download")).toBe(false);
    expect(isAudioFile(bytes([0, 0, 0, 0x20], "ftypisom"), "", "download")).toBe(false);
    expect(isAudioFile(bytes([0x1a, 0x45, 0xdf, 0xa3]), "", "download")).toBe(false); // WebM
  });
});

describe("sniffFormat", () => {
  it("still identifies the picture formats", () => {
    expect(sniffFormat(bytes("GIF89a"))).toBe("gif");
    expect(sniffFormat(bytes([0xff, 0xd8, 0xff, 0xe0]))).toBe("jpeg");
    expect(sniffFormat(bytes([0, 0, 0, 0x20], "ftypisom"))).toBe("mp4");
    expect(sniffFormat(bytes([0x1f, 0x8b]))).toBe("tgs");
  });
});
