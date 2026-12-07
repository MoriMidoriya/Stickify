"use client";

import { ImageOff, Volume2, X } from "lucide-react";
import { cx } from "./ui";
import type { RecentSticker } from "./useProjects";

interface RecentStickersProps {
  stickers: RecentSticker[];
  /** The project open in the editor, if any. */
  openId: string | null;
  /** True while the editor is busy and can't open another sticker. */
  busy: boolean;
  onOpen: (id: string) => void;
  onDelete: (id: string) => void;
}

/**
 * Stickers made on this device. Each one keeps its source file, its settings
 * and its added sound, so tapping it reopens the editor where it was left.
 */
export function RecentStickers({ stickers, openId, busy, onOpen, onDelete }: RecentStickersProps) {
  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold text-fg">Recent stickers</h2>
        <p className="text-xs text-muted">
          Tap one to edit it again, with its sound and settings as you left them. Saved on this
          device only.
        </p>
      </div>

      <ul className="grid grid-cols-3 gap-3 sm:grid-cols-5 md:grid-cols-6">
        {stickers.map(({ record, url }) => (
          <li key={record.id} className="relative">
            <button
              type="button"
              disabled={busy}
              onClick={() => onOpen(record.id)}
              aria-label={`Edit ${record.name}`}
              aria-current={record.id === openId ? "true" : undefined}
              className={cx(
                "checker relative block aspect-square w-full overflow-hidden rounded-xl border-2 transition-colors disabled:opacity-60",
                record.id === openId ? "border-accent" : "border-line hover:border-muted",
              )}
            >
              {url ? (
                // A blob URL made in the browser: next/image has nothing to optimise here.
                // eslint-disable-next-line @next/next/no-img-element
                <img src={url} alt="" loading="lazy" className="size-full" />
              ) : (
                <ImageOff className="m-auto size-6 text-muted" aria-hidden />
              )}
              {record.hasSound ? (
                <span className="absolute bottom-1 left-1 inline-flex size-5 items-center justify-center rounded-full bg-black/55 text-white">
                  <Volume2 className="size-3" aria-hidden />
                  <span className="sr-only">Has sound</span>
                </span>
              ) : null}
            </button>
            <button
              type="button"
              onClick={() => onDelete(record.id)}
              aria-label={`Delete ${record.name}`}
              title="Delete this sticker and its files"
              className="absolute -right-1.5 -top-1.5 inline-flex size-7 items-center justify-center rounded-full border border-line bg-surface text-muted shadow-sm transition-colors hover:bg-danger-soft hover:text-danger"
            >
              <X className="size-4" aria-hidden />
            </button>
            <p className="mt-1 truncate text-center text-[11px] text-muted" title={record.name}>
              {record.name}
            </p>
          </li>
        ))}
      </ul>
    </div>
  );
}
