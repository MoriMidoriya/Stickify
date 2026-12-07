import { useMemo } from "react";

interface WaveformProps {
  /** Loudest level of each slice of the sound, 0..1. */
  peaks: Float32Array;
  /** The selected part, as fractions (0..1) of the whole sound. */
  from: number;
  to: number;
  disabled?: boolean;
}

/**
 * A sound drawn as vertical bars, with the selected part highlighted. Drawn as
 * SVG in the theme's own colours, so it follows light and dark mode by itself.
 */
export function Waveform({ peaks, from, to, disabled }: WaveformProps) {
  const path = useMemo(() => {
    let out = "";
    for (let index = 0; index < peaks.length; index++) {
      // Even silence gets a dot, so the length of the sound stays visible.
      const half = Math.max(0.04, Math.min(1, peaks[index])) * 46;
      out += `M${index + 0.5} ${(50 - half).toFixed(1)}V${(50 + half).toFixed(1)}`;
    }
    return out;
  }, [peaks]);

  const bars = (
    <svg
      viewBox={`0 0 ${Math.max(1, peaks.length)} 100`}
      preserveAspectRatio="none"
      className="absolute inset-0 size-full"
      aria-hidden
    >
      <path
        d={path}
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );

  const left = Math.max(0, Math.min(1, from)) * 100;
  const right = (1 - Math.max(0, Math.min(1, to))) * 100;

  return (
    <div className="relative size-full">
      <div className="absolute inset-0 text-muted opacity-40">{bars}</div>
      <div
        className={disabled ? "absolute inset-0 text-muted" : "absolute inset-0 text-accent"}
        style={{ clipPath: `inset(0 ${right}% 0 ${left}%)` }}
      >
        {bars}
      </div>
    </div>
  );
}
