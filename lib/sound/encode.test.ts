import { describe, expect, it } from "vitest";
import { encodeWav, type PcmAudio } from "./encode";

function pcm(channels: number[][], sampleRate = 48_000): PcmAudio {
  const data = channels.map((channel) => Float32Array.from(channel));
  return {
    sampleRate,
    numberOfChannels: data.length,
    length: data[0]?.length ?? 0,
    getChannelData: (channel) => data[channel],
  };
}

async function bytesOf(blob: Blob): Promise<DataView> {
  return new DataView(await blob.arrayBuffer());
}

function ascii(view: DataView, offset: number, length: number): string {
  let out = "";
  for (let i = 0; i < length; i++) out += String.fromCharCode(view.getUint8(offset + i));
  return out;
}

describe("encodeWav", () => {
  it("writes a valid 16-bit PCM header", async () => {
    const blob = encodeWav(pcm([[0, 0.5, -0.5], [0, 0.25, -0.25]], 44_100));
    expect(blob.type).toBe("audio/wav");
    const view = await bytesOf(blob);

    expect(view.byteLength).toBe(44 + 3 * 2 * 2);
    expect(ascii(view, 0, 4)).toBe("RIFF");
    expect(view.getUint32(4, true)).toBe(view.byteLength - 8);
    expect(ascii(view, 8, 4)).toBe("WAVE");
    expect(ascii(view, 12, 4)).toBe("fmt ");
    expect(view.getUint16(20, true)).toBe(1);
    expect(view.getUint16(22, true)).toBe(2);
    expect(view.getUint32(24, true)).toBe(44_100);
    expect(view.getUint32(28, true)).toBe(44_100 * 4);
    expect(view.getUint16(32, true)).toBe(4);
    expect(view.getUint16(34, true)).toBe(16);
    expect(ascii(view, 36, 4)).toBe("data");
    expect(view.getUint32(40, true)).toBe(12);
  });

  it("interleaves the channels and scales samples to 16 bits", async () => {
    const view = await bytesOf(encodeWav(pcm([[1, -1], [0.5, 0]])));
    expect(view.getInt16(44, true)).toBe(32767); // left, frame 0
    expect(view.getInt16(46, true)).toBe(16384); // right, frame 0 (0.5 * 32767, rounded)
    expect(view.getInt16(48, true)).toBe(-32768); // left, frame 1
    expect(view.getInt16(50, true)).toBe(0); // right, frame 1
  });

  it("clamps samples outside the valid range instead of wrapping", async () => {
    const view = await bytesOf(encodeWav(pcm([[4, -4]])));
    expect(view.getInt16(44, true)).toBe(32767);
    expect(view.getInt16(46, true)).toBe(-32768);
  });

  it("writes an empty but valid file for no audio", async () => {
    const view = await bytesOf(encodeWav(pcm([[]])));
    expect(view.byteLength).toBe(44);
    expect(view.getUint32(40, true)).toBe(0);
  });
});
