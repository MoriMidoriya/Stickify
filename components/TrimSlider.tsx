"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { formatSeconds, formatTimecode } from "@/lib/client/files";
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
  onChange: (start: number, end: number) => void;
}

const STEP = 0.05;
const NUDGE = 0.1;
/** Width of the native thumb, to line the highlight up with the thumb centres. */
const THUMB = 22;

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Start/end trim control. Dragging a handle past the allowed length pushes the
 * other handle along, so one handle can slide the whole selection through a
 * long video.
 */
export function TrimSlider({
  duration,
  start,
  end,
  minSpan,
  maxSpan,
  comfortableSpan,
  disabled,
  onChange,
}: TrimSliderProps) {
  const span = end - start;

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

  const nudgeButton =
    "inline-flex size-8 items-center justify-center rounded-lg border border-line bg-surface text-muted transition-colors hover:bg-surface-2 hover:text-fg disabled:opacity-40";

  return (
    <div>
      <div className="relative h-11">
        <div className="absolute inset-x-0 top-1/2 h-2 -translate-y-1/2 rounded-full bg-surface-2" />
        <div
          className={cx(
            "absolute top-1/2 h-2 -translate-y-1/2 rounded-full",
            span > comfortableSpan + 0.01 ? "bg-warn" : "bg-accent",
          )}
          style={{ left: position(start), right: `calc(100% - ${position(end)})` }}
        />
        <input
          type="range"
          className="trim-range"
          aria-label="Trim start"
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
          aria-label="Trim end"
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
            aria-label="Move start earlier"
            disabled={disabled || start <= 0}
            onClick={() => moveStart(start - NUDGE)}
          >
            <ChevronLeft className="size-4" aria-hidden />
          </button>
          <span className="min-w-12 text-center font-medium text-fg">{formatTimecode(start)}</span>
          <button
            type="button"
            className={nudgeButton}
            aria-label="Move start later"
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
            aria-label="Move end earlier"
            disabled={disabled}
            onClick={() => moveEnd(end - NUDGE)}
          >
            <ChevronLeft className="size-4" aria-hidden />
          </button>
          <span className="min-w-12 text-center font-medium text-fg">{formatTimecode(end)}</span>
          <button
            type="button"
            className={nudgeButton}
            aria-label="Move end later"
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
