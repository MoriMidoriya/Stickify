"use client";

import { Download, FileArchive, Pencil, Trash2, Volume2, X } from "lucide-react";
import { toast } from "sonner";
import { downloadBlob, formatKb, slugify } from "@/lib/client/files";
import { buildPackZip, buildWastickers, packProblem } from "@/lib/pack/export";
import { PACK_MAX, type PackMeta, type PackSticker } from "@/lib/pack/store";
import { SendToWhatsApp } from "./SendToWhatsApp";
import { Button } from "./ui";

export interface PackEntry {
  sticker: PackSticker;
  /** Object URL for the thumbnail. */
  url: string;
}

interface PackTrayProps {
  entries: PackEntry[];
  meta: PackMeta;
  /** Saved projects that can still be reopened; stickers made from them get an Edit button. */
  editable: ReadonlySet<string>;
  /** True while the editor is busy and can't open another sticker. */
  busy: boolean;
  onMetaChange: (meta: PackMeta) => void;
  onEdit: (projectId: string) => void;
  onRemove: (id: string) => void;
  onClear: () => void;
}

const metaInput =
  "h-10 w-full rounded-xl border border-line bg-surface px-3 text-sm text-fg placeholder:text-muted";

export function PackTray({ entries, meta, editable, busy, onMetaChange, onEdit, onRemove, onClear }: PackTrayProps) {
  const stickers = entries.map((entry) => entry.sticker);
  const problem = packProblem(stickers);
  const baseName = slugify(meta.title, "stickify-pack");
  const withSound = stickers.filter((sticker) => sticker.sound).length;

  function exportFile(build: () => Blob, extension: string) {
    try {
      downloadBlob(build(), `${baseName}.${extension}`);
    } catch {
      toast.error("Couldn't build the pack file. Try removing the last sticker you added.");
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-fg">Sticker pack</h2>
          <p className="text-xs text-muted">
            {entries.length} of {PACK_MAX} · saved on this device
          </p>
        </div>
        <Button size="sm" variant="ghost" onClick={onClear} icon={<Trash2 className="size-4" aria-hidden />}>
          Clear
        </Button>
      </div>

      <ul className="grid grid-cols-3 gap-3 sm:grid-cols-5 md:grid-cols-6">
        {entries.map(({ sticker, url }) => {
          const projectId = sticker.projectId && editable.has(sticker.projectId) ? sticker.projectId : null;
          return (
            <li key={sticker.id} className="group relative">
              <div className="checker relative aspect-square overflow-hidden rounded-xl border border-line">
                {/* A blob URL made in the browser: next/image has nothing to optimise here. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={url} alt={sticker.name} loading="lazy" className="size-full" />
                {sticker.sound ? (
                  <span
                    className="absolute bottom-1 left-1 inline-flex size-5 items-center justify-center rounded-full bg-black/55 text-white"
                    title="Has sound (kept for the .zip export; packs are silent for now)"
                  >
                    <Volume2 className="size-3" aria-hidden />
                    <span className="sr-only">Has sound</span>
                  </span>
                ) : null}
              </div>
              <button
                type="button"
                onClick={() => onRemove(sticker.id)}
                aria-label={`Remove ${sticker.name} from the pack`}
                className="absolute -right-1.5 -top-1.5 inline-flex size-7 items-center justify-center rounded-full border border-line bg-surface text-muted shadow-sm transition-colors hover:bg-danger-soft hover:text-danger"
              >
                <X className="size-4" aria-hidden />
              </button>
              {projectId ? (
                <button
                  type="button"
                  onClick={() => onEdit(projectId)}
                  disabled={busy}
                  aria-label={`Edit ${sticker.name}`}
                  title="Edit this sticker"
                  className="absolute -left-1.5 -top-1.5 inline-flex size-7 items-center justify-center rounded-full border border-line bg-surface text-muted shadow-sm transition-colors hover:bg-accent-soft hover:text-accent disabled:opacity-50"
                >
                  <Pencil className="size-3.5" aria-hidden />
                </button>
              ) : null}
              <p className="mt-1 truncate text-center text-[11px] text-muted">
                {sticker.animated ? "Animated" : "Still"} · {formatKb(sticker.size)}
              </p>
            </li>
          );
        })}
      </ul>

      <div className="grid gap-2 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-muted">Pack name</span>
          <input
            type="text"
            maxLength={64}
            value={meta.title}
            onChange={(event) => onMetaChange({ ...meta, title: event.target.value })}
            className={metaInput}
          />
        </label>
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-muted">Author</span>
          <input
            type="text"
            maxLength={64}
            value={meta.author}
            onChange={(event) => onMetaChange({ ...meta, author: event.target.value })}
            className={metaInput}
          />
        </label>
      </div>

      <SendToWhatsApp
        stickers={entries.map((entry) => ({ id: entry.sticker.id, webp: entry.sticker.webp }))}
        noun={entries.length === 1 ? "this sticker" : `all ${entries.length} stickers`}
      />

      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <Button
          variant="primary"
          disabled={problem !== null}
          onClick={() => exportFile(() => buildWastickers(stickers, meta), "wastickers")}
          icon={<Download className="size-4" aria-hidden />}
        >
          Sticker Maker file (.wastickers)
        </Button>
        <Button
          onClick={() => exportFile(() => buildPackZip(stickers, meta), "zip")}
          icon={<FileArchive className="size-4" aria-hidden />}
        >
          Download pack (.zip)
        </Button>
      </div>
      <p className="text-xs text-muted">
        {problem ??
          "Open the .wastickers file on your phone with the Sticker Maker app, then tap Add to WhatsApp."}
      </p>
      {withSound > 0 ? (
        <p className="text-xs text-muted">
          {withSound === 1 ? "One sticker has" : `${withSound} stickers have`} sound. Packs are silent
          for now, because WhatsApp hasn&apos;t opened sound to sticker apps. The .zip includes each
          sound file next to its sticker.
        </p>
      ) : null}
    </div>
  );
}
