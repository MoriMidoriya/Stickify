"use client";

import { CheckCheck, Grid2x2, Moon, Pause, Play, Sun } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { LoadedMedia } from "@/lib/media/loadMedia";
import { StickerRenderer, type StickerStyle } from "@/lib/sticker/render";
import { cx } from "./ui";

interface ChatPreviewProps {
  media: LoadedMedia;
  style: StickerStyle;
  start: number;
  end: number;
  /** False while converting: the preview freezes so it can't disturb frame extraction. */
  active: boolean;
}

function prefersDarkChat(): boolean {
  const explicit = document.documentElement.getAttribute("data-theme");
  if (explicit) return explicit === "dark";
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

/**
 * Live sticker preview inside a WhatsApp-style chat. It draws through the same
 * renderer the encoder uses, so the preview is exactly what will be exported.
 */
export function ChatPreview({ media, style, start, end, active }: ChatPreviewProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const latest = useRef({ style, start, end });
  // Only ever rendered after a file is loaded in the browser, so reading the DOM here is safe.
  const [darkChat, setDarkChat] = useState(prefersDarkChat);
  const [showGrid, setShowGrid] = useState(false);
  const [playing, setPlaying] = useState(true);

  useEffect(() => {
    latest.current = { style, start, end };
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const renderer = new StickerRenderer(canvas);

    const draw = () => {
      const current = latest.current;
      const frame = media.previewFrame(current.start, current.end);
      if (frame) renderer.render(frame.draw, frame.width, frame.height, current.style);
    };

    media.setPreviewPlaying(active && playing);
    if (!active) {
      draw();
      return;
    }

    let handle = requestAnimationFrame(function tick() {
      draw();
      handle = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(handle);
  }, [media, active, playing]);

  const isAnimated = media.kind !== "still";
  const toggleClass = (on: boolean) =>
    cx(
      "inline-flex size-9 items-center justify-center rounded-lg transition-colors",
      on ? "bg-black/10 text-[var(--chat-in-fg)]" : "text-[var(--chat-meta)] hover:bg-black/5",
    );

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
            <div className={cx("rounded-lg", showGrid && "checker")}>
              <canvas
                ref={canvasRef}
                role="img"
                aria-label="Preview of the sticker"
                className="block size-52 sm:size-60"
              />
            </div>
            <div className="mt-1 flex justify-end">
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
