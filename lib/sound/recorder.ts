/**
 * Voice recording through the microphone (getUserMedia + MediaRecorder).
 * Everything stays in the browser: the recording is a Blob in memory.
 */

export type RecorderProblem = "unsupported" | "insecure" | "denied" | "no-microphone" | "busy" | "failed";

/** An error whose message can be shown to the user as-is. */
export class RecorderError extends Error {
  constructor(
    readonly problem: RecorderProblem,
    message: string,
  ) {
    super(message);
    this.name = "RecorderError";
  }
}

const MESSAGES: Record<RecorderProblem, string> = {
  unsupported:
    "This browser can't record sound. If you opened this page inside another app (Instagram, Facebook, X), open it in Chrome or Safari instead.",
  insecure: "Recording only works on a secure (https) page.",
  denied:
    "The microphone is blocked for this site. Allow it in your browser's site settings (the icon next to the address), then try again.",
  "no-microphone": "No microphone was found on this device.",
  busy: "The microphone is in use by another app. Close that app and try again.",
  failed: "Recording didn't work. Please try again.",
};

function problem(kind: RecorderProblem): RecorderError {
  return new RecorderError(kind, MESSAGES[kind]);
}

/** Why recording can't work here at all, or null when it is worth trying. */
export function recordingUnavailable(): RecorderError | null {
  if (typeof window === "undefined") return problem("unsupported");
  if (!window.isSecureContext) return problem("insecure");
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
    return problem("unsupported");
  }
  return null;
}

/** Ask for the microphone. Shows the browser's permission prompt the first time. */
export async function openMicrophone(): Promise<MediaStream> {
  const unavailable = recordingUnavailable();
  if (unavailable) throw unavailable;
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
  } catch (error) {
    const name = error instanceof DOMException ? error.name : "";
    if (name === "NotAllowedError" || name === "SecurityError") throw problem("denied");
    if (name === "NotFoundError" || name === "OverconstrainedError") throw problem("no-microphone");
    if (name === "NotReadableError" || name === "AbortError") throw problem("busy");
    throw problem("failed");
  }
}

export function closeMicrophone(stream: MediaStream): void {
  stream.getTracks().forEach((track) => track.stop());
}

/** Formats in order of preference; the first one the browser can record wins. */
const RECORDING_TYPES = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus", "audio/webm"];

function recordingType(): string | undefined {
  return RECORDING_TYPES.find((type) => MediaRecorder.isTypeSupported(type));
}

export interface Recording {
  /** Resolves with the recording once it has stopped (by itself, or through stop()). */
  readonly finished: Promise<Blob>;
  /** Stop and keep what was recorded. */
  stop(): void;
  /** Stop and throw the recording away; `finished` rejects with an AbortError. */
  cancel(): void;
}

/**
 * Start recording from an open microphone. Stops by itself after `maxSeconds`.
 * The microphone stays open; close it with closeMicrophone() when done.
 */
export function startRecording(stream: MediaStream, maxSeconds: number): Recording {
  let recorder: MediaRecorder;
  try {
    const mimeType = recordingType();
    recorder = new MediaRecorder(stream, mimeType ? { mimeType, audioBitsPerSecond: 128_000 } : undefined);
  } catch {
    throw problem("unsupported");
  }

  const chunks: Blob[] = [];
  let cancelled = false;
  // Nothing is recorded until start() below; this only limits how long it may run.
  const timer = setTimeout(stop, Math.max(0.2, maxSeconds) * 1000);

  const finished = new Promise<Blob>((resolve, reject) => {
    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) chunks.push(event.data);
    };
    recorder.onerror = () => reject(problem("failed"));
    recorder.onstop = () => {
      clearTimeout(timer);
      if (cancelled) {
        reject(new DOMException("Recording cancelled", "AbortError"));
        return;
      }
      const blob = new Blob(chunks, { type: recorder.mimeType || chunks[0]?.type || "audio/webm" });
      if (blob.size === 0) reject(problem("failed"));
      else resolve(blob);
    };
  });
  // Callers that cancel don't wait for the result; that must not count as an unhandled error.
  finished.catch(() => {});

  function stop() {
    clearTimeout(timer);
    if (recorder.state !== "inactive") recorder.stop();
  }

  try {
    recorder.start();
  } catch {
    clearTimeout(timer);
    throw problem("failed");
  }

  return {
    finished,
    stop,
    cancel: () => {
      cancelled = true;
      stop();
    },
  };
}

/**
 * A live loudness reading (0..1) from the microphone, for a level meter that
 * shows the recording is picking something up. Returns a function to stop it.
 */
export function watchLevel(stream: MediaStream, onLevel: (level: number) => void): () => void {
  let context: AudioContext;
  try {
    context = new AudioContext();
  } catch {
    return () => {};
  }
  const analyser = context.createAnalyser();
  analyser.fftSize = 512;
  const input = context.createMediaStreamSource(stream);
  input.connect(analyser);
  const samples = new Float32Array(analyser.fftSize);

  let handle = requestAnimationFrame(function read() {
    analyser.getFloatTimeDomainData(samples);
    let peak = 0;
    for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
    onLevel(Math.min(1, peak));
    handle = requestAnimationFrame(read);
  });

  return () => {
    cancelAnimationFrame(handle);
    input.disconnect();
    context.close().catch(() => {});
  };
}
