"use client";

import { CheckCheck, Grid2x2, Moon, Pause, Play, Sun, Volume2, VolumeX } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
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
  /** Kept up to date with how many seconds into the sticker the preview is (null while nothing moves). */
  clock?: { current: number | null };
  /** How far the picture can be moved each way, as fractions of the sticker's size. */
  moveLimits?: { x: number; y: number };
  /**
   * True when part of the picture is cut off above or below, so dragging up
   * and down chooses what shows. The preview then keeps vertical swipes for
   * itself instead of letting them scroll the page.
   */
  keepSwipes?: boolean;
  /** The picture was dragged (or nudged with the arrow keys) to this position. */
  onMove?: (offsetX: number, offsetY: number) => void;
}

/** One press of an arrow key moves the picture this far (a fraction of the sticker's size). */
const NUDGE = 0.01;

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
export function ChatPreview({
  media,
  style,
  start,
  end,
  active,
  sound,
  recording = false,
  clock,
  moveLimits,
  keepSwipes = false,
  onMove,
}: ChatPreviewProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const latest = useRef({ style, start, end });
  /** Where a drag of the picture began: the pointer, and the picture's position then. */
  const drag = useRef<{ pointer: number; x: number; y: number; offsetX: number; offsetY: number } | null>(null);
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
      if (clock) clock.current = null;
      draw();
      return;
    }

    let wasBlocked = false;
    let handle = requestAnimationFrame(function tick() {
      draw();
      const current = latest.current;
      // A still image has no clock of its own: its sound just loops.
      const position = isAnimated ? media.previewPosition(current.start, current.end) : null;
      if (preview) {
        preview.sync(position, audible && (moving || !isAnimated));
        if (preview.blocked !== wasBlocked) {
          wasBlocked = preview.blocked;
          setBlocked(wasBlocked);
        }
      }
      if (clock) clock.current = position ?? preview?.position ?? null;
      handle = requestAnimationFrame(tick);
    });
    return () => {
      cancelAnimationFrame(handle);
      preview?.halt();
      if (clock) clock.current = null;
    };
  }, [media, active, moving, audible, isAnimated, clock]);

  const movable = Boolean(onMove && moveLimits && (moveLimits.x > 0.004 || moveLimits.y > 0.004));
  // On a touch screen a swipe up or down over the preview scrolls the page, as anywhere else,
  // unless that is the way to choose which part of the picture shows. (A drag that sets off
  // sideways still moves the picture in every direction.)
  const touchAction = !movable
    ? "auto"
    : !keepSwipes
      ? "pan-y"
      : (moveLimits?.x ?? 0) > 0.004
        ? "none"
        : "pan-x";

  function beginDrag(event: PointerEvent<HTMLCanvasElement>) {
    if (!movable || (event.pointerType === "mouse" && event.button !== 0)) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      pointer: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      offsetX: style.offsetX ?? 0,
      offsetY: style.offsetY ?? 0,
    };
  }

  function continueDrag(event: PointerEvent<HTMLCanvasElement>) {
    const origin = drag.current;
    const size = event.currentTarget.clientWidth;
    if (!origin || origin.pointer !== event.pointerId || !onMove || size <= 0) return;
    // The canvas shows the whole sticker, so a fraction of its width is the same fraction of the sticker.
    onMove(origin.offsetX + (event.clientX - origin.x) / size, origin.offsetY + (event.clientY - origin.y) / size);
  }

  function endDrag(event: PointerEvent<HTMLCanvasElement>) {
    if (drag.current?.pointer === event.pointerId) drag.current = null;
  }

  /** The browser took the gesture over (to scroll the page): put the picture back where it was. */
  function cancelDrag(event: PointerEvent<HTMLCanvasElement>) {
    const origin = drag.current;
    if (!origin || origin.pointer !== event.pointerId) return;
    drag.current = null;
    onMove?.(origin.offsetX, origin.offsetY);
  }

  function nudge(event: KeyboardEvent<HTMLCanvasElement>) {
    if (!movable || !onMove) return;
    const step = event.shiftKey ? NUDGE * 5 : NUDGE;
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    onMove((style.offsetX ?? 0) + move[0], (style.offsetY ?? 0) + move[1]);
  }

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
                aria-label={
                  movable
                    ? "Preview of the sticker. Drag it, or use the arrow keys, to move the picture."
                    : "Preview of the sticker"
                }
                tabIndex={movable ? 0 : undefined}
                onPointerDown={beginDrag}
                onPointerMove={continueDrag}
                onPointerUp={endDrag}
                onPointerCancel={cancelDrag}
                onKeyDown={nudge}
                style={{ touchAction }}
                className={cx(
                  "block size-52 rounded-lg sm:size-60",
                  movable && "cursor-grab select-none active:cursor-grabbing",
                )}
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
