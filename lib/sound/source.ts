/**
 * Reads the audio out of a file: a video's own sound track, a voice
 * recording, or an MP3 / M4A / WAV / OGG the user added.
 *
 * Only the part that is asked for gets decoded, so a five-minute song costs
 * no more memory than a ten-second clip. Where the browser can't decode a
 * file that way (no WebCodecs audio decoder, or a container the demuxer
 * doesn't know) it falls back to decoding the whole file once, for small
 * files only.
 */

/** An error whose message can be shown to the user as-is. */
export class SoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SoundError";
  }
}

export interface SoundSource {
  /** Seconds. */
  readonly duration: number;
  /**
   * The audio between `start` and `end` (seconds), at the file's own sample
   * rate. Anything outside the file is silence.
   */
  decode(start: number, end: number): Promise<AudioBuffer>;
  dispose(): void;
}

export interface OpenSoundOptions {
  /**
   * The file time that counts as second 0. Videos pass their picture's first
   * timestamp, so sound and picture share one clock. Defaults to the first
   * audio timestamp.
   */
  origin?: number;
}

/** Whole-file decoding keeps everything in memory, so it is only used for small files. */
const MAX_WHOLE_FILE_BYTES = 40 * 1024 * 1024;
/** More channels than stereo are folded down to the first two. */
const MAX_CHANNELS = 2;

type Mediabunny = typeof import("mediabunny");
type AudioTrack = InstanceType<Mediabunny["InputAudioTrack"]>;

function emptyBuffer(seconds: number, sampleRate: number, channels: number): AudioBuffer {
  return new AudioBuffer({
    length: Math.max(1, Math.round(seconds * sampleRate)),
    numberOfChannels: Math.max(1, Math.min(MAX_CHANNELS, channels)),
    sampleRate,
  });
}

/** Copy `source` into `target`, with its first sample landing at frame `at` (which may be negative). */
function paste(target: AudioBuffer, source: AudioBuffer, at: number): void {
  const from = Math.max(0, -at);
  const to = Math.max(0, at);
  const count = Math.min(source.length - from, target.length - to);
  if (count <= 0) return;
  for (let channel = 0; channel < target.numberOfChannels; channel++) {
    // A mono file fills both channels.
    const data = source.getChannelData(Math.min(channel, source.numberOfChannels - 1));
    target.getChannelData(channel).set(data.subarray(from, from + count), to);
  }
}

/** Remembers the most recent decode, because the editor re-mixes the same range on every tweak. */
class LastDecode {
  private key = "";
  private value: Promise<AudioBuffer> | null = null;

  get(start: number, end: number, decode: () => Promise<AudioBuffer>): Promise<AudioBuffer> {
    const key = `${start.toFixed(4)}:${end.toFixed(4)}`;
    if (this.value && this.key === key) return this.value;
    const value = decode();
    this.key = key;
    this.value = value;
    // A failed decode must not be served again.
    value.catch(() => {
      if (this.value === value) this.value = null;
    });
    return value;
  }

  clear(): void {
    this.value = null;
  }
}

/** Decodes just the requested range through the demuxer and WebCodecs. */
class RangeSource implements SoundSource {
  private readonly cache = new LastDecode();
  private disposed = false;

  constructor(
    private readonly mediabunny: Mediabunny,
    private readonly input: InstanceType<Mediabunny["Input"]>,
    private readonly track: AudioTrack,
    private readonly origin: number,
    private readonly sampleRate: number,
    private readonly channels: number,
    readonly duration: number,
  ) {}

  decode(start: number, end: number): Promise<AudioBuffer> {
    return this.cache.get(start, end, () => this.read(start, end));
  }

  private async read(start: number, end: number): Promise<AudioBuffer> {
    if (this.disposed) throw new SoundError("That sound is no longer open.");
    const { origin, sampleRate } = this;
    const out = emptyBuffer(Math.max(0, end - start), sampleRate, this.channels);
    const sink = new this.mediabunny.AudioBufferSink(this.track);
    for await (const { buffer, timestamp } of sink.buffers(origin + start, origin + end)) {
      // The first buffer usually begins a little before `start`.
      paste(out, buffer, Math.round((timestamp - origin - start) * sampleRate));
    }
    return out;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.cache.clear();
    this.input.dispose();
  }
}

/** Holds the whole decoded file; used where range decoding isn't available. */
class WholeFileSource implements SoundSource {
  readonly duration: number;

  constructor(private readonly full: AudioBuffer) {
    this.duration = full.duration;
  }

  async decode(start: number, end: number): Promise<AudioBuffer> {
    const { full } = this;
    const out = emptyBuffer(Math.max(0, end - start), full.sampleRate, full.numberOfChannels);
    paste(out, full, -Math.round(start * full.sampleRate));
    return out;
  }

  dispose(): void {}
}

async function openRange(blob: Blob, options: OpenSoundOptions): Promise<SoundSource | "none" | null> {
  const mediabunny = await import("mediabunny");
  const input = new mediabunny.Input({
    source: new mediabunny.BlobSource(blob),
    formats: mediabunny.ALL_FORMATS,
  });
  try {
    const track = await input.getPrimaryAudioTrack();
    if (!track) {
      input.dispose();
      return "none";
    }
    if (!(await track.canDecode())) {
      input.dispose();
      return null;
    }
    const [first, end, sampleRate, channels] = await Promise.all([
      track.getFirstTimestamp(),
      track.computeDuration(),
      track.getSampleRate(),
      track.getNumberOfChannels(),
    ]);
    const origin = options.origin ?? first;
    const duration = end - origin;
    if (!(duration > 0) || !(sampleRate > 0)) {
      input.dispose();
      return null;
    }
    return new RangeSource(mediabunny, input, track, origin, sampleRate, channels, duration);
  } catch {
    input.dispose();
    return null;
  }
}

async function openWholeFile(blob: Blob): Promise<SoundSource | null> {
  if (blob.size > MAX_WHOLE_FILE_BYTES || typeof OfflineAudioContext === "undefined") return null;
  try {
    const context = new OfflineAudioContext(1, 1, 48_000);
    const full = await context.decodeAudioData(await blob.arrayBuffer());
    return full.length > 0 ? new WholeFileSource(full) : null;
  } catch {
    return null;
  }
}

/**
 * The audio in a file, or null when it has none (a silent video) or it can't
 * be decoded in this browser.
 */
export async function findSound(blob: Blob, options: OpenSoundOptions = {}): Promise<SoundSource | null> {
  const ranged = await openRange(blob, options).catch(() => null);
  if (ranged === "none") return null;
  return ranged ?? (await openWholeFile(blob));
}

/** Open a file the user added as a sound. Throws SoundError with a user-facing message. */
export async function openSoundSource(blob: Blob, options: OpenSoundOptions = {}): Promise<SoundSource> {
  if (blob.size === 0) throw new SoundError("That file is empty.");
  const source = await findSound(blob, options);
  if (!source) {
    throw new SoundError("Couldn't read any sound from that file. Try an MP3, M4A, WAV or OGG file.");
  }
  return source;
}

const opened = new WeakMap<Blob, Promise<SoundSource>>();

/**
 * The sound source for an added clip, opened once per file. The cache holds
 * on to nothing by itself: it goes away together with the Blob.
 */
export function soundSourceFor(blob: Blob): Promise<SoundSource> {
  let source = opened.get(blob);
  if (!source) {
    source = openSoundSource(blob);
    opened.set(blob, source);
    source.catch(() => opened.delete(blob));
  }
  return source;
}
