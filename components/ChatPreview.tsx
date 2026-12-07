"use client";

import { CheckCheck, Grid2x2, Moon, Pause, Play, Sun, Volume2, VolumeX } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { LoadedMedia } from "@/lib/media/loadMedia";
import { SoundPreview } from "@/lib/sound/preview";
import { StickerRenderer, type StickerStyle } from "@/lib/sticker/render";
import { cx } from "./ui";

interface ChatPreviewProps {
  media: LoadedMedia;
  style: StickerStyle;
  start: number;
  end: number;
  /** False while converting: the preview freezes so it can't disturb frame extraction. */
  active: boolean;
  /** The sticker's sound as it currently stands, or null for a silent sticker. */
  sound: AudioBuffer | null;
  /** True while a voice recording is being made: the picture plays, the sound stays off. */
  recording?: boolean;
}

function prefersDarkChat(): boolean {
  const explicit = document.documentElement.getAttribute("data-theme");
  if (explicit) return explicit === "dark";
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

/** Whether the user wants to hear the preview; remembered while the page is open. */
let soundWanted = true;

/**
 * Live sticker preview inside a WhatsApp-style chat. It draws through the same
 * renderer the encoder uses, so the preview is exactly what will be exported,
 * and plays the sticker's sound in step with the picture.
 */
export function ChatPreview({ media, style, start, end, active, sound, recording = false }: ChatPreviewProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const latest = useRef({ style, start, end });
  const player = useRef<SoundPreview | null>(null);
  // Only ever rendered after a file is loaded in the browser, so reading the DOM here is safe.
  const [darkChat, setDarkChat] = useState(prefersDarkChat);
  const [showGrid, setShowGrid] = useState(false);
  const [playing, setPlaying] = useState(true);
  const [soundOn, setSoundOn] = useState(() => soundWanted);
  /** True when the browser is holding the sound back until the page is tapped. */
  const [blocked, setBlocked] = useState(false);

  useEffect(() => {
    latest.current = { style, start, end };
  });

  useEffect(() => {
    const preview = new SoundPreview();
    player.current = preview;
    return () => {
      player.current = null;
      preview.dispose();
    };
  }, []);

  useEffect(() => {
    player.current?.setMix(sound);
  }, [sound]);

  const isAnimated = media.kind !== "still";
  const moving = playing || recording;
  const audible = soundOn && !recording;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const renderer = new StickerRenderer(canvas);
    const preview = player.current;

    const draw = () => {
      const current = latest.current;
      const frame = media.previewFrame(current.start, current.end);
      if (frame) renderer.render(frame.draw, frame.width, frame.height, current.style);
    };

    media.setPreviewPlaying(active && moving);
    if (!active) {
      preview?.halt();
      draw();
      return;
    }

    let wasBlocked = false;
    let handle = requestAnimationFrame(function tick() {
      draw();
      if (preview) {
        const current = latest.current;
        // A still image has no clock of its own: its sound just loops.
        const position = isAnimated ? media.previewPosition(current.start, current.end) : null;
        preview.sync(position, audible && (moving || !isAnimated));
        if (preview.blocked !== wasBlocked) {
          wasBlocked = preview.blocked;
          setBlocked(wasBlocked);
        }
      }
      handle = requestAnimationFrame(tick);
    });
    return () => {
      cancelAnimationFrame(handle);
      preview?.halt();
    };
  }, [media, active, moving, audible, isAnimated]);

  function toggleSound() {
    // This tap is the gesture browsers want before they let sound play.
    player.current?.unlock();
    const next = blocked ? true : !soundOn;
    soundWanted = next;
    setSoundOn(next);
  }

  const toggleClass = (on: boolean) =>
    cx(
      "inline-flex size-9 items-center justify-center rounded-lg transition-colors",
      on ? "bg-black/10 text-[var(--chat-in-fg)]" : "text-[var(--chat-meta)] hover:bg-black/5",
    );
  const hearing = soundOn && !blocked;
  const speakerLabel = recording
    ? "Sound is off while recording"
    : hearing
      ? "Mute the preview"
      : "Play the sticker's sound";

  return (
    <div className="chat overflow-hidden rounded-2xl border border-line" data-chat={darkChat ? "dark" : "light"}>
      <div className="flex items-center justify-between px-2 pt-2">
        <span className="px-2 text-xs font-medium text-[var(--chat-meta)]">Chat preview</span>
        <div className="flex items-center gap-1">
          {isAnimated ? (
            <button
              type="button"
              className={toggleClass(false)}
              aria-label={playing ? "Pause preview" : "Play preview"}
              title={playing ? "Pause preview" : "Play preview"}
              onClick={() => setPlaying((value) => !value)}
            >
              {playing ? <Pause className="size-4" aria-hidden /> : <Play className="size-4" aria-hidden />}
            </button>
          ) : null}
          <button
            type="button"
            className={toggleClass(showGrid)}
            aria-pressed={showGrid}
            aria-label="Show transparency grid"
            title="Show transparency grid"
            onClick={() => setShowGrid((value) => !value)}
          >
            <Grid2x2 className="size-4" aria-hidden />
          </button>
          <button
            type="button"
            className={toggleClass(false)}
            aria-label={darkChat ? "Preview on a light chat" : "Preview on a dark chat"}
            title={darkChat ? "Preview on a light chat" : "Preview on a dark chat"}
            onClick={() => setDarkChat((value) => !value)}
          >
            {darkChat ? <Sun className="size-4" aria-hidden /> : <Moon className="size-4" aria-hidden />}
          </button>
        </div>
      </div>

      <div className="space-y-2 px-3 pb-4 pt-2">
        <div className="flex">
          <div className="max-w-[75%] rounded-lg rounded-tl-none bg-[var(--chat-in)] px-2.5 py-1.5 text-sm text-[var(--chat-in-fg)] shadow-sm">
            ok that one needs to be a sticker
            <span className="ml-2 align-bottom text-[10px] text-[var(--chat-meta)]">12:41</span>
          </div>
        </div>

        <div className="flex justify-end">
          <div>
            <div className={cx("relative rounded-lg", showGrid && "checker")}>
              <canvas
                ref={canvasRef}
                role="img"
                aria-label="Preview of the sticker"
                className="block size-52 sm:size-60"
              />
              {sound ? (
                // The speaker badge WhatsApp shows on stickers that have sound.
                <button
                  type="button"
                  onClick={toggleSound}
                  disabled={recording}
                  aria-pressed={hearing}
                  aria-label={speakerLabel}
                  title={speakerLabel}
                  className="absolute bottom-1.5 left-1.5 inline-flex size-9 items-center justify-center rounded-full bg-black/55 text-white shadow-sm backdrop-blur-sm transition-colors hover:bg-black/70 disabled:opacity-60"
                >
                  {hearing && !recording ? (
                    <Volume2 className="size-4" aria-hidden />
                  ) : (
                    <VolumeX className="size-4" aria-hidden />
                  )}
                </button>
              ) : null}
            </div>
            <div className="mt-1 flex items-center justify-end gap-2">
              {sound && blocked && soundOn && !recording ? (
                <span className="text-[10px] text-[var(--chat-meta)]">Tap the speaker to hear it</span>
              ) : null}
              <span className="inline-flex items-center gap-1 rounded-full bg-[var(--chat-pill)] px-2 py-0.5 text-[10px] text-[var(--chat-meta)] shadow-sm">
                12:42
                <CheckCheck className="size-3.5 text-sky-500" aria-hidden />
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
