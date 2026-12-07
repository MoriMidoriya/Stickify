"use client";

import { Check, PackagePlus, Pencil, X } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { UserError } from "@/lib/client/api";
import { fetchTelegramFile, telegramFileUrl } from "@/lib/client/telegram";
import { MediaError, loadMedia } from "@/lib/media/loadMedia";
import { PACK_MAX } from "@/lib/pack/store";
import type { TelegramSetSuccess, TelegramSticker } from "@/lib/shared/types";
import { killEncoderPool } from "@/lib/sticker/encoderPool";
import { DEFAULT_STICKER_SECONDS, convertToSticker, type StickerResult } from "@/lib/stickerConverter";
import { Button, ProgressBar, cx } from "./ui";

interface TelegramSetImporterProps {
  set: TelegramSetSuccess;
  /** Caption font; unused here but required by the renderer's style. */
  fontFamily: string;
  /** How many more stickers the pack tray can take. */
  room: number;
  /** True while the editor is converting or exporting. */
  disabled: boolean;
  onAdd: (made: StickerResult, name: string, emoji?: string) => Promise<string | null>;
  /** Open a single sticker in the editor, for trimming or captions. */
  onEdit: (file: Blob, name: string) => void;
  onBusyChange: (busy: boolean) => void;
  onClose: () => void;
}

interface BatchProgress {
  done: number;
  total: number;
}

const FILE_EXTENSION: Record<TelegramSticker["format"], string> = {
  static: "webp",
  animated: "tgs",
  video: "webm",
};

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

/**
 * Shows a Telegram sticker set and converts the chosen stickers straight into
 * the pack tray, one after another, with the default framing.
 */
export function TelegramSetImporter({
  set,
  fontFamily,
  room,
  disabled,
  onAdd,
  onEdit,
  onBusyChange,
  onClose,
}: TelegramSetImporterProps) {
  const [selected, setSelected] = useState<Set<string>>(
    () => new Set(set.stickers.slice(0, Math.max(0, Math.min(room, PACK_MAX))).map((sticker) => sticker.id)),
  );
  const [converted, setConverted] = useState<Set<string>>(() => new Set());
  const [progress, setProgress] = useState<BatchProgress | null>(null);
  const abort = useRef<AbortController | null>(null);

  const running = progress !== null;
  const remaining = set.stickers.length - converted.size;
  const animatedCount = set.stickers.filter((sticker) => sticker.format !== "static").length;
  const kind =
    animatedCount === 0 ? "still" : animatedCount === set.stickers.length ? "animated" : "mixed";

  function toggle(id: string) {
    if (running) return;
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) {
        next.delete(id);
      } else if (next.size >= room) {
        toast.info(
          room > 0
            ? `The pack has room for ${room} more. WhatsApp packs hold ${PACK_MAX} stickers.`
            : "The pack is full. Export it and clear the tray to convert more.",
        );
        return current;
      } else {
        next.add(id);
      }
      return next;
    });
  }

  function selectNext() {
    const fresh = set.stickers.filter((sticker) => !converted.has(sticker.id)).slice(0, Math.max(0, room));
    setSelected(new Set(fresh.map((sticker) => sticker.id)));
  }

  function nameFor(sticker: TelegramSticker): string {
    return `${set.name}-${set.stickers.indexOf(sticker) + 1}`;
  }

  async function convertSelected() {
    const queue = set.stickers.filter((sticker) => selected.has(sticker.id));
    if (queue.length === 0 || running || disabled) return;

    const controller = new AbortController();
    abort.current = controller;
    onBusyChange(true);
    setProgress({ done: 0, total: queue.length });

    let added = 0;
    let failed = 0;
    let full = false;
    try {
      for (const [index, sticker] of queue.entries()) {
        if (controller.signal.aborted) break;
        setProgress({ done: index, total: queue.length });
        try {
          const file = await fetchTelegramFile(sticker.id, controller.signal);
          const media = await loadMedia(file, `${nameFor(sticker)}.${FILE_EXTENSION[sticker.format]}`);
          try {
            const made = await convertToSticker({
              media,
              style: { fit: "fit", topText: "", bottomText: "", fontFamily },
              start: 0,
              end: Math.min(media.duration, DEFAULT_STICKER_SECONDS),
              fps: 15,
              signal: controller.signal,
            });
            if (controller.signal.aborted) break;
            const id = await onAdd(made, nameFor(sticker), sticker.emoji);
            if (id === null) {
              full = true;
              break;
            }
            added += 1;
            setConverted((current) => new Set(current).add(sticker.id));
            setSelected((current) => {
              const next = new Set(current);
              next.delete(sticker.id);
              return next;
            });
          } finally {
            media.dispose();
          }
        } catch (error) {
          if (controller.signal.aborted || isAbort(error)) break;
          // A set-wide problem (rate limit, missing token) will fail every sticker: stop early.
          if (error instanceof UserError && (error.code === "RATE_LIMITED" || error.code === "NOT_CONFIGURED")) {
            toast.error(error.message);
            break;
          }
          failed += 1;
          if (!(error instanceof UserError) && !(error instanceof MediaError)) console.error(error);
        }
      }
    } finally {
      if (abort.current === controller) abort.current = null;
      setProgress(null);
      onBusyChange(false);
    }

    if (added > 0) {
      toast.success(
        `Added ${added} sticker${added === 1 ? "" : "s"} to your pack.` +
          (failed > 0 ? ` ${failed} couldn't be converted.` : ""),
      );
    } else if (failed > 0) {
      toast.error("None of those stickers could be converted.");
    }
    if (full) toast.info("The pack is full. Export it and clear the tray to convert more.");
  }

  function cancel() {
    abort.current?.abort();
    // Stops the encoder threads immediately instead of letting them finish a pass.
    killEncoderPool();
  }

  async function editSelected() {
    const sticker = set.stickers.find((candidate) => selected.has(candidate.id));
    if (!sticker || running || disabled) return;
    try {
      const file = await fetchTelegramFile(sticker.id);
      onEdit(file, `${nameFor(sticker)}.${FILE_EXTENSION[sticker.format]}`);
    } catch (error) {
      toast.error(error instanceof UserError ? error.message : "Couldn't download that sticker.");
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="truncate text-lg font-semibold text-fg">{set.title}</h2>
          <p className="text-xs text-muted">
            Telegram set · {set.stickers.length} stickers · {kind}
          </p>
        </div>
        <Button size="sm" variant="ghost" onClick={onClose} disabled={running} icon={<X className="size-4" aria-hidden />}>
          Close
        </Button>
      </div>

      <p className="text-xs leading-5 text-muted">
        Tap stickers to choose them. A WhatsApp pack holds {PACK_MAX} stickers; your pack has room
        for {Math.max(0, room)} more.
        {kind === "mixed"
          ? " This set mixes still and animated stickers: the still ones are added as animations that don't move, because a WhatsApp pack can't contain both kinds."
          : ""}
      </p>

      <ul className="grid max-h-80 grid-cols-5 gap-2 overflow-y-auto rounded-xl border border-line bg-surface-2/40 p-2 sm:grid-cols-8">
        {set.stickers.map((sticker, index) => {
          const isSelected = selected.has(sticker.id);
          const isDone = converted.has(sticker.id);
          const preview = sticker.thumbnail ?? (sticker.format === "static" ? sticker.id : null);
          return (
            <li key={sticker.id}>
              <button
                type="button"
                aria-pressed={isSelected}
                aria-label={`Sticker ${index + 1}${sticker.emoji ? ` ${sticker.emoji}` : ""}${isDone ? ", already added" : ""}`}
                disabled={running}
                onClick={() => toggle(sticker.id)}
                className={cx(
                  "checker relative block aspect-square w-full overflow-hidden rounded-lg border-2 transition-colors disabled:cursor-default",
                  isSelected ? "border-accent" : "border-transparent hover:border-line",
                  isDone && !isSelected && "opacity-45",
                )}
              >
                {preview ? (
                  // Small preview served by this site's own Telegram relay.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={telegramFileUrl(preview)}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    className="size-full object-contain"
                  />
                ) : (
                  <span className="flex size-full items-center justify-center text-2xl">{sticker.emoji ?? "•"}</span>
                )}
                {isSelected || isDone ? (
                  <span
                    className={cx(
                      "absolute right-0.5 top-0.5 inline-flex size-4 items-center justify-center rounded-full",
                      isSelected ? "bg-accent text-accent-fg" : "bg-surface text-muted",
                    )}
                  >
                    <Check className="size-3" aria-hidden />
                  </span>
                ) : null}
              </button>
            </li>
          );
        })}
      </ul>

      {running ? (
        <div className="rounded-xl border border-line bg-surface-2/60 p-3.5" aria-live="polite">
          <div className="mb-2 flex items-center justify-between gap-3">
            <span className="text-sm font-medium text-fg">
              Converting sticker {Math.min(progress.done + 1, progress.total)} of {progress.total}…
            </span>
            <Button size="sm" variant="ghost" onClick={cancel} icon={<X className="size-4" aria-hidden />}>
              Stop
            </Button>
          </div>
          <ProgressBar fraction={progress.done / progress.total} label="Converting Telegram stickers" />
        </div>
      ) : (
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <Button
            variant="primary"
            disabled={selected.size === 0 || disabled}
            onClick={convertSelected}
            icon={<PackagePlus className="size-4" aria-hidden />}
          >
            {selected.size > 0 ? `Convert ${selected.size} to pack` : remaining === 0 ? "All stickers added" : "Choose stickers to convert"}
          </Button>
          {selected.size === 1 ? (
            <Button disabled={disabled} onClick={editSelected} icon={<Pencil className="size-4" aria-hidden />}>
              Open in editor
            </Button>
          ) : null}
          {remaining > 0 && room > 0 ? (
            <Button size="sm" variant="ghost" onClick={selectNext}>
              Select next {Math.min(room, remaining)}
            </Button>
          ) : null}
          <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())} disabled={selected.size === 0}>
            Clear selection
          </Button>
        </div>
      )}
    </div>
  );
}
