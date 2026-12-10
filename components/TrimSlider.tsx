"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useRef, type PointerEvent } from "react";
import { formatSeconds, formatTimecode } from "@/lib/client/files";
import { Waveform } from "./sound/Waveform";
import { cx } from "./ui";

interface TrimSliderProps {
  duration: number;
  start: number;
  end: number;
  /** Shortest and longest selectable range, in seconds. */
  minSpan: number;
  maxSpan: number;
  /** Ranges longer than this get a gentle warning colour. */
  comfortableSpan: number;
  disabled?: boolean;
  /** What is being trimmed, for screen readers: "Trim" gives "Trim start" and "Trim end". */
  label?: string;
  /** Drawn behind the handles instead of the plain bar: a sound's waveform. */
  peaks?: Float32Array;
  /**
   * Asked on every animation frame for the moment that is playing right now
   * (in the same seconds as `start` and `end`), or null when it isn't playing.
   * Shown as a line moving over the waveform.
   */
  playhead?: () => number | null;
  onChange: (start: number, end: number) => void;
}

const STEP = 0.05;
const NUDGE = 0.1;
/** Width of the native thumb, to line the highlight up with the thumb centres. */
const THUMB = 22;

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

/** A line over the waveform at the moment that is playing. Moves without re-rendering anything. */
function Playhead({ read, duration }: { read: () => number | null; duration: number }) {
  const line = useRef<HTMLDivElement>(null);
  const latest = useRef(read);
  useEffect(() => {
    latest.current = read;
  });

  useEffect(() => {
    let handle = requestAnimationFrame(function tick() {
      const element = line.current;
      if (element) {
        const time = latest.current();
        if (time === null || !(duration > 0)) {
          element.style.opacity = "0";
        } else {
          element.style.opacity = "1";
          element.style.left = `${Math.min(1, Math.max(0, time / duration)) * 100}%`;
        }
      }
      handle = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(handle);
  }, [duration]);

  return (
    <div
      ref={line}
      aria-hidden
      className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 rounded-full bg-fg opacity-0"
    />
  );
}

/**
 * Start/end trim control. Dragging a handle past the allowed length pushes the
 * other handle along, and dragging the selected stretch between the handles
 * slides the whole selection, so it can be moved through a long video or
 * sound without changing its length.
 */
export function TrimSlider({
  duration,
  start,
  end,
  minSpan,
  maxSpan,
  comfortableSpan,
  disabled,
  label = "Trim",
  peaks,
  playhead,
  onChange,
}: TrimSliderProps) {
  const span = end - start;
  const lower = label.toLowerCase();
  const track = useRef<HTMLDivElement>(null);
  /** Where a drag of the whole selection began. */
  const slide = useRef<{ pointer: number; x: number; start: number; end: number } | null>(null);

  function moveStart(value: number) {
    const nextStart = Math.min(Math.max(0, value), duration - minSpan);
    let nextEnd = end;
    if (nextEnd - nextStart < minSpan) nextEnd = nextStart + minSpan;
    if (nextEnd - nextStart > maxSpan) nextEnd = nextStart + maxSpan;
    onChange(round(nextStart), round(Math.min(duration, nextEnd)));
  }

  function moveEnd(value: number) {
    const nextEnd = Math.max(Math.min(duration, value), minSpan);
    let nextStart = start;
    if (nextEnd - nextStart < minSpan) nextStart = nextEnd - minSpan;
    if (nextEnd - nextStart > maxSpan) nextStart = nextEnd - maxSpan;
    onChange(round(Math.max(0, nextStart)), round(nextEnd));
  }

  const position = (time: number) =>
    `calc(${duration > 0 ? time / duration : 0} * (100% - ${THUMB}px) + ${THUMB / 2}px)`;

  /** Dragging the selected stretch slides it along as a whole, keeping its length. */
  function beginSlide(event: PointerEvent<HTMLDivElement>) {
    if (disabled || (event.pointerType === "mouse" && event.button !== 0)) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    slide.current = { pointer: event.pointerId, x: event.clientX, start, end };
  }

  function continueSlide(event: PointerEvent<HTMLDivElement>) {
    const origin = slide.current;
    const width = (track.current?.clientWidth ?? 0) - THUMB;
    if (!origin || origin.pointer !== event.pointerId || width <= 0) return;
    const length = origin.end - origin.start;
    const moved = ((event.clientX - origin.x) / width) * duration;
    const nextStart = round(Math.min(Math.max(0, origin.start + moved), Math.max(0, duration - length)));
    onChange(nextStart, round(Math.min(duration, nextStart + length)));
  }

  function endSlide(event: PointerEvent<HTMLDivElement>) {
    if (slide.current?.pointer === event.pointerId) slide.current = null;
  }

  /** The browser took the gesture over (to scroll the page): put the selection back where it was. */
  function cancelSlide(event: PointerEvent<HTMLDivElement>) {
    const origin = slide.current;
    if (!origin || origin.pointer !== event.pointerId) return;
    slide.current = null;
    onChange(origin.start, origin.end);
  }

  // Nothing to slide when the selection already spans the whole thing.
  const slidable = !disabled && duration - span > 0.01;

  const nudgeButton =
    "inline-flex size-8 items-center justify-center rounded-lg border border-line bg-surface text-muted transition-colors hover:bg-surface-2 hover:text-fg disabled:opacity-40";

  return (
    <div>
      <div ref={track} className="relative h-11">
        {peaks ? (
          // Inset by half a handle, so each handle's centre sits on the moment it selects.
          <div
            className="absolute inset-y-0 rounded-lg bg-surface-2"
            style={{ left: THUMB / 2, right: THUMB / 2 }}
          >
            <Waveform
              peaks={peaks}
              from={duration > 0 ? start / duration : 0}
              to={duration > 0 ? end / duration : 1}
              disabled={disabled}
            />
            {playhead ? <Playhead read={playhead} duration={duration} /> : null}
          </div>
        ) : (
          <>
            <div className="absolute inset-x-0 top-1/2 h-2 -translate-y-1/2 rounded-full bg-surface-2" />
            <div
              className={cx(
                "absolute top-1/2 h-2 -translate-y-1/2 rounded-full",
                span > comfortableSpan + 0.01 ? "bg-warn" : "bg-accent",
              )}
              style={{ left: position(start), right: `calc(100% - ${position(end)})` }}
            />
          </>
        )}
        {slidable ? (
          // Sits between the handles (which stay on top of it) and moves both at once.
          <div
            onPointerDown={beginSlide}
            onPointerMove={continueSlide}
            onPointerUp={endSlide}
            onPointerCancel={cancelSlide}
            title="Drag to move the selection"
            className="absolute inset-y-0 cursor-grab touch-pan-y active:cursor-grabbing"
            style={{
              left: `calc(${position(start)} + ${THUMB / 2}px)`,
              right: `calc(100% - ${position(end)} + ${THUMB / 2}px)`,
            }}
          />
        ) : null}
        <input
          type="range"
          className="trim-range"
          aria-label={`${label} start`}
          min={0}
          max={duration}
          step={STEP}
          value={start}
          disabled={disabled}
          onChange={(event) => moveStart(Number(event.target.value))}
          // Keep the start handle reachable when both handles sit at the far end.
          style={{ zIndex: start > duration / 2 ? 2 : 1 }}
        />
        <input
          type="range"
          className="trim-range"
          aria-label={`${label} end`}
          min={0}
          max={duration}
          step={STEP}
          value={end}
          disabled={disabled}
          onChange={(event) => moveEnd(Number(event.target.value))}
          style={{ zIndex: start > duration / 2 ? 1 : 2 }}
        />
      </div>

      <div className="mt-1 flex items-center justify-between gap-2 text-xs tabular-nums text-muted">
        <div className="flex items-center gap-1">
          <button
            type="button"
            className={nudgeButton}
            aria-label={`Move ${lower} start earlier`}
            disabled={disabled || start <= 0}
            onClick={() => moveStart(start - NUDGE)}
          >
            <ChevronLeft className="size-4" aria-hidden />
          </button>
          <span className="min-w-12 text-center font-medium text-fg">{formatTimecode(start)}</span>
          <button
            type="button"
            className={nudgeButton}
            aria-label={`Move ${lower} start later`}
            disabled={disabled}
            onClick={() => moveStart(start + NUDGE)}
          >
            <ChevronRight className="size-4" aria-hidden />
          </button>
        </div>

        <span
          className={cx(
            "rounded-full px-2 py-0.5 font-medium",
            span > comfortableSpan + 0.01 ? "bg-warn-soft text-warn" : "bg-accent-soft text-accent",
          )}
        >
          {formatSeconds(span)}
        </span>

        <div className="flex items-center gap-1">
          <button
            type="button"
            className={nudgeButton}
            aria-label={`Move ${lower} end earlier`}
            disabled={disabled}
            onClick={() => moveEnd(end - NUDGE)}
          >
            <ChevronLeft className="size-4" aria-hidden />
          </button>
          <span className="min-w-12 text-center font-medium text-fg">{formatTimecode(end)}</span>
          <button
            type="button"
            className={nudgeButton}
            aria-label={`Move ${lower} end later`}
            disabled={disabled || end >= duration}
            onClick={() => moveEnd(end + NUDGE)}
          >
            <ChevronRight className="size-4" aria-hidden />
          </button>
        </div>
      </div>
    </div>
  );
}
