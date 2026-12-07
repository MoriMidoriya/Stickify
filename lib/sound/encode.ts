/**
 * Writes finished audio to a file: M4A (AAC) where the browser can encode it,
 * WAV everywhere else.
 */

/** The parts of an AudioBuffer the WAV writer needs (so it can be tested without one). */
export interface PcmAudio {
  readonly sampleRate: number;
  readonly numberOfChannels: number;
  readonly length: number;
  getChannelData(channel: number): Float32Array;
}

export interface SoundFile {
  blob: Blob;
  extension: "m4a" | "wav";
}

let aacReady: Promise<boolean> | null = null;

/**
 * Make sure AAC can be encoded. Chrome, Edge and Safari 26+ have an encoder
 * built in. Firefox and desktop Linux don't, so there a WebAssembly encoder
 * is downloaded the first time it is needed. Resolves false when neither works.
 */
export function ensureAacEncoder(): Promise<boolean> {
  aacReady ??= (async () => {
    const mediabunny = await import("mediabunny");
    const check = () =>
      mediabunny.canEncodeAudio("aac", { numberOfChannels: 2, sampleRate: 48_000 }).catch(() => false);
    if (await check()) return true;
    try {
      const { registerAacEncoder } = await import("@mediabunny/aac-encoder");
      registerAacEncoder();
      return await check();
    } catch {
      return false;
    }
  })();
  return aacReady;
}

/** Encode as AAC in an MP4 container (.m4a), the format phones and WhatsApp expect for audio. */
export async function encodeM4a(audio: AudioBuffer): Promise<Blob> {
  if (!(await ensureAacEncoder())) throw new Error("This browser has no AAC encoder.");
  const mediabunny = await import("mediabunny");
  const target = new mediabunny.BufferTarget();
  const output = new mediabunny.Output({
    format: new mediabunny.Mp4OutputFormat({ fastStart: "in-memory" }),
    target,
  });
  const source = new mediabunny.AudioBufferSource({
    codec: "aac",
    quality: new mediabunny.Quality("high"),
  });
  output.addAudioTrack(source);
  try {
    await output.start();
    await source.add(audio);
    source.close();
    await output.finalize();
  } catch (error) {
    await output.cancel().catch(() => {});
    throw error;
  }
  if (!target.buffer) throw new Error("The audio encoder produced no data.");
  return new Blob([target.buffer], { type: "audio/mp4" });
}

/** The audio type WhatsApp uses for voice notes and for the sound of a sound sticker. */
export const OGG_OPUS_MIME = "audio/ogg; codecs=opus";

/** Mix every channel down to one. */
function toMono(audio: AudioBuffer): AudioBuffer {
  if (audio.numberOfChannels === 1) return audio;
  const mono = new AudioBuffer({ length: audio.length, numberOfChannels: 1, sampleRate: audio.sampleRate });
  const out = mono.getChannelData(0);
  for (let channel = 0; channel < audio.numberOfChannels; channel++) {
    const data = audio.getChannelData(channel);
    for (let index = 0; index < out.length; index++) out[index] += data[index];
  }
  for (let index = 0; index < out.length; index++) out[index] /= audio.numberOfChannels;
  return mono;
}

/**
 * Encode as mono Opus in an Ogg container, the format of a WhatsApp voice
 * note. Needs the browser's own Opus encoder (Chrome, Edge, Brave, Firefox).
 */
export async function encodeOgg(audio: AudioBuffer, bitrate = 48_000): Promise<Uint8Array> {
  const mediabunny = await import("mediabunny");
  const supported = await mediabunny
    .canEncodeAudio("opus", { numberOfChannels: 1, sampleRate: audio.sampleRate, bitrate })
    .catch(() => false);
  if (!supported) throw new Error("This browser has no Opus encoder.");

  const target = new mediabunny.BufferTarget();
  const output = new mediabunny.Output({ format: new mediabunny.OggOutputFormat(), target });
  const source = new mediabunny.AudioBufferSource({ codec: "opus", bitrate });
  output.addAudioTrack(source);
  try {
    await output.start();
    await source.add(toMono(audio));
    source.close();
    await output.finalize();
  } catch (error) {
    await output.cancel().catch(() => {});
    throw error;
  }
  if (!target.buffer) throw new Error("The audio encoder produced no data.");
  return new Uint8Array(target.buffer);
}

/** Uncompressed 16-bit WAV. Needs no codec, so it works in every browser. */
export function encodeWav(audio: PcmAudio): Blob {
  const channels = audio.numberOfChannels;
  const frames = audio.length;
  const bytesPerFrame = channels * 2;
  const dataBytes = frames * bytesPerFrame;
  const view = new DataView(new ArrayBuffer(44 + dataBytes));
  const text = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
  };

  text(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true); // size of the format block
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, channels, true);
  view.setUint32(24, audio.sampleRate, true);
  view.setUint32(28, audio.sampleRate * bytesPerFrame, true);
  view.setUint16(32, bytesPerFrame, true);
  view.setUint16(34, 16, true); // bits per sample
  text(36, "data");
  view.setUint32(40, dataBytes, true);

  const data = Array.from({ length: channels }, (_, channel) => audio.getChannelData(channel));
  let offset = 44;
  for (let frame = 0; frame < frames; frame++) {
    for (let channel = 0; channel < channels; channel++) {
      const sample = Math.max(-1, Math.min(1, data[channel][frame]));
      view.setInt16(offset, Math.round(sample < 0 ? sample * 0x8000 : sample * 0x7fff), true);
      offset += 2;
    }
  }
  return new Blob([view.buffer], { type: "audio/wav" });
}

/** The sound on its own, as M4A when possible and WAV otherwise. */
export async function encodeSoundFile(audio: AudioBuffer): Promise<SoundFile> {
  try {
    return { blob: await encodeM4a(audio), extension: "m4a" };
  } catch {
    return { blob: encodeWav(audio), extension: "wav" };
  }
}
