"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  RecorderError,
  closeMicrophone,
  openMicrophone,
  startRecording,
  watchLevel,
  type Recording,
} from "@/lib/sound/recorder";

export type RecorderPhase =
  | { kind: "idle" }
  /** Waiting for the browser's microphone permission. */
  | { kind: "asking" }
  | { kind: "countdown"; left: number }
  | { kind: "recording"; elapsed: number; level: number }
  | { kind: "saving" };

interface VoiceRecorderOptions {
  /** Recording stops by itself after this many seconds. */
  maxSeconds: number;
  /** Called the moment recording starts, to restart the picture alongside it. */
  onStart: () => void;
  /** Receives the finished recording. */
  onFinish: (recording: Blob) => Promise<unknown>;
}

const COUNTDOWN_FROM = 3;
const COUNTDOWN_STEP_MS = 800;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Voice recording for the sound panel: asks for the microphone, counts down
 * 3-2-1, records until stopped or until the sticker's length is reached.
 */
export function useVoiceRecorder({ maxSeconds, onStart, onFinish }: VoiceRecorderOptions) {
  const [phase, setPhase] = useState<RecorderPhase>({ kind: "idle" });
  // Each attempt gets a number; a cancelled attempt sees that it is no longer the current one.
  const attempt = useRef(0);
  const recording = useRef<Recording | null>(null);
  const cleanup = useRef<(() => void) | null>(null);

  function release() {
    cleanup.current?.();
    cleanup.current = null;
    recording.current = null;
  }

  async function start() {
    if (phase.kind !== "idle") return;
    const mine = ++attempt.current;
    const current = () => attempt.current === mine;

    setPhase({ kind: "asking" });
    let stream: MediaStream;
    try {
      stream = await openMicrophone();
    } catch (error) {
      if (!current()) return;
      setPhase({ kind: "idle" });
      toast.error(error instanceof RecorderError ? error.message : "Recording didn't work. Please try again.", {
        duration: 9000,
      });
      return;
    }
    if (!current()) {
      closeMicrophone(stream);
      return;
    }
    cleanup.current = () => closeMicrophone(stream);

    for (let left = COUNTDOWN_FROM; left > 0; left--) {
      setPhase({ kind: "countdown", left });
      await sleep(COUNTDOWN_STEP_MS);
      if (!current()) return;
    }

    let active: Recording;
    try {
      active = startRecording(stream, maxSeconds);
    } catch (error) {
      release();
      setPhase({ kind: "idle" });
      toast.error(error instanceof RecorderError ? error.message : "Recording didn't work. Please try again.");
      return;
    }
    recording.current = active;
    onStart();

    const startedAt = performance.now();
    let level = 0;
    const stopLevel = watchLevel(stream, (value) => {
      level = value;
    });
    const ticker = setInterval(() => {
      if (current()) setPhase({ kind: "recording", elapsed: (performance.now() - startedAt) / 1000, level });
    }, 80);
    cleanup.current = () => {
      clearInterval(ticker);
      stopLevel();
      closeMicrophone(stream);
    };
    setPhase({ kind: "recording", elapsed: 0, level: 0 });

    let blob: Blob;
    try {
      blob = await active.finished;
    } catch (error) {
      if (!current()) return;
      release();
      setPhase({ kind: "idle" });
      if (error instanceof RecorderError) toast.error(error.message);
      return;
    }
    if (!current()) return;
    release();

    setPhase({ kind: "saving" });
    try {
      await onFinish(blob);
    } finally {
      if (current()) setPhase({ kind: "idle" });
    }
  }

  /** Stop and keep the recording. */
  function stop() {
    recording.current?.stop();
  }

  /** Abandon the countdown or the recording. */
  function cancel() {
    attempt.current += 1;
    recording.current?.cancel();
    release();
    setPhase({ kind: "idle" });
  }

  // Leaving the editor mid-recording must not leave the microphone on.
  useEffect(() => {
    return () => {
      attempt.current += 1;
      recording.current?.cancel();
      cleanup.current?.();
      cleanup.current = null;
    };
  }, []);

  return { phase, start, stop, cancel, active: phase.kind !== "idle" };
}
