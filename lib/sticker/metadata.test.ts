import { describe, expect, it } from "vitest";
import { readStickerMetadata, setWebpExif, stickerExif } from "./metadata";

const META = {
  packId: "app.stickify.sound",
  packName: "Stickify",
  publisher: "Stickify",
  emojis: ["🔊"],
  soundSha256: "q83vEjRWeJA=",
};

function chunk(id: string, payload: number[]): number[] {
  const size = payload.length;
  const bytes = [...id].map((char) => char.charCodeAt(0));
  bytes.push(size & 0xff, (size >> 8) & 0xff, (size >> 16) & 0xff, (size >> 24) & 0xff, ...payload);
  if (size & 1) bytes.push(0);
  return bytes;
}

/** An extended-format WebP shell: VP8X, ANIM and one (fake) frame of the given size. */
function animatedWebp(frameBytes: number, extra: number[] = []): Uint8Array {
  const body = [
    ...chunk("VP8X", [0x02, 0, 0, 0, 0xff, 0x01, 0, 0xff, 0x01, 0]),
    ...chunk("ANIM", [0, 0, 0, 0, 0, 0]),
    ...chunk("ANMF", Array.from({ length: frameBytes }, (_, index) => index & 0xff)),
    ...extra,
  ];
  const size = body.length + 4;
  return new Uint8Array([
    ...[..."RIFF"].map((char) => char.charCodeAt(0)),
    size & 0xff,
    (size >> 8) & 0xff,
    (size >> 16) & 0xff,
    (size >> 24) & 0xff,
    ...[..."WEBP"].map((char) => char.charCodeAt(0)),
    ...body,
  ]);
}

function riffSize(webp: Uint8Array): number {
  return new DataView(webp.buffer, webp.byteOffset, webp.byteLength).getUint32(4, true);
}

describe("stickerExif", () => {
  it("writes the header WhatsApp's own stickers use, then the JSON", () => {
    const exif = stickerExif(META);
    expect([...exif.subarray(0, 14)]).toEqual([
      0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00, 0x01, 0x00, 0x41, 0x57, 0x07, 0x00,
    ]);
    const length = new DataView(exif.buffer).getUint32(14, true);
    expect(length).toBe(exif.length - 22);
    expect(JSON.parse(new TextDecoder().decode(exif.subarray(22)))).toEqual({
      "sticker-pack-id": "app.stickify.sound",
      "sticker-pack-name": "Stickify",
      "sticker-pack-publisher": "Stickify",
      emojis: ["🔊"],
      "sound-sha256": "q83vEjRWeJA=",
    });
  });

  it("leaves the sound hash out of a silent sticker", () => {
    const exif = stickerExif({ ...META, soundSha256: undefined });
    expect(new TextDecoder().decode(exif.subarray(22))).not.toContain("sound-sha256");
  });
});

describe("setWebpExif", () => {
  it("adds the metadata, sets the EXIF flag and keeps the file well formed", () => {
    const original = animatedWebp(40);
    const tagged = setWebpExif(original, stickerExif(META));

    expect(riffSize(tagged)).toBe(tagged.length - 8);
    expect(tagged.length % 2).toBe(0);
    expect(tagged[20] & 0x08).toBe(0x08);
    // The animation flag and everything before the new chunk are untouched.
    expect(tagged[20] & 0x02).toBe(0x02);
    expect([...tagged.subarray(21, original.length)]).toEqual([...original.subarray(21)]);
    expect(readStickerMetadata(tagged)?.["sound-sha256"]).toBe("q83vEjRWeJA=");
  });

  it("pads an odd-sized frame and an odd-sized metadata block", () => {
    const tagged = setWebpExif(animatedWebp(41), stickerExif({ ...META, packName: "Odd" }));
    expect(riffSize(tagged)).toBe(tagged.length - 8);
    expect(tagged.length % 2).toBe(0);
    expect(readStickerMetadata(tagged)?.["sticker-pack-name"]).toBe("Odd");
  });

  it("replaces metadata that is already there", () => {
    const first = setWebpExif(animatedWebp(40), stickerExif({ ...META, soundSha256: "old" }));
    const second = setWebpExif(first, stickerExif(META));
    expect(second.length).toBeLessThanOrEqual(first.length + 16);
    expect(readStickerMetadata(second)?.["sound-sha256"]).toBe("q83vEjRWeJA=");
    const text = new TextDecoder("latin1").decode(second);
    expect(text.split("EXIF").length - 1).toBe(1);
  });

  it("refuses a simple WebP, which has no header to flag", () => {
    const simple = new Uint8Array([
      ...[..."RIFF"].map((char) => char.charCodeAt(0)),
      16, 0, 0, 0,
      ...[..."WEBP"].map((char) => char.charCodeAt(0)),
      ...chunk("VP8 ", [1, 2, 3, 4]),
    ]);
    expect(() => setWebpExif(simple, stickerExif(META))).toThrow();
  });

  it("reports no metadata for a sticker without any", () => {
    expect(readStickerMetadata(animatedWebp(40))).toBeNull();
  });
});
