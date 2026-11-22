"use client";

import { CheckCircle2, Download, Film, ImageDown, PackagePlus, RefreshCw, Share2 } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { canShareFile, downloadBlob, formatKb, formatSeconds, shareFile } from "@/lib/client/files";
import {
  GALLERY_MAX_SECONDS,
  canMakeVideo,
  type GalleryFile,
  type GalleryFormat,
} from "@/lib/galleryExport";
import { STICKER_SIZE } from "@/lib/sticker/render";
import type { StickerResult } from "@/lib/stickerConverter";
import { Button, ProgressBar } from "./ui";

export type GalleryState =
  | { status: "idle" }
  | { status: "working"; format: GalleryFormat; fraction: number }
  | { status: "ready"; file: GalleryFile };

interface ResultCardProps {
  result: StickerResult;
  /** Object URL of the sticker, for the preview image. */
  previewUrl: string;
  /** File name without extension. */
  fileName: string;
  /** True when the editor settings changed after this sticker was made. */
  stale: boolean;
  inPack: boolean;
  packFull: boolean;
  onAddToPack: () => void;
  gallery: GalleryState;
  onMakeGallery: (format: GalleryFormat) => void;
}

function Badge({ children, tone = "neutral" }: { children: ReactNode; tone?: "neutral" | "good" }) {
  return (
    <span
      className={
        tone === "good"
          ? "inline-flex items-center gap-1.5 rounded-full bg-accent-soft px-2.5 py-1 text-xs font-medium text-accent"
          : "inline-flex items-center gap-1.5 rounded-full bg-surface-2 px-2.5 py-1 text-xs font-medium text-fg"
      }
    >
      {children}
    </span>
  );
}

function formatSize(bytes: number): string {
  return bytes >= 1_000_000 ? `${(bytes / 1_000_000).toFixed(1)} MB` : formatKb(bytes);
}

const FORMAT_NAMES: Record<GalleryFile["extension"], string> = {
  mp4: "video",
  gif: "GIF",
  png: "PNG",
};

/** The "phone gallery" route: a clip (or PNG) for WhatsApp's own sticker maker. */
function GalleryExport({
  animated,
  fileName,
  gallery,
  onMake,
}: {
  animated: boolean;
  fileName: string;
  gallery: GalleryState;
  onMake: (format: GalleryFormat) => void;
}) {
  // Rendered only after a conversion in the browser, so browser APIs are available.
  const [videoSupported] = useState(canMakeVideo);
  const file = useMemo(() => {
    if (gallery.status !== "ready") return null;
    const { blob, extension } = gallery.file;
    return new File([blob], `${fileName}.${extension}`, { type: blob.type });
  }, [gallery, fileName]);
  const shareable = useMemo(() => (file ? canShareFile(file) : false), [file]);

  const working = gallery.status === "working";
  const made = gallery.status === "ready" ? gallery.file : null;

  async function share() {
    if (!file) return;
    try {
      await shareFile(file);
    } catch {
      toast.error("Sharing didn't work on this device. Use Download instead.");
    }
  }

  return (
    <div className="rounded-xl border border-line bg-surface-2/50 p-3.5">
      <p className="text-sm font-medium text-fg">No sticker app? Use WhatsApp&apos;s own sticker maker</p>
      <p className="mt-1 text-xs leading-5 text-muted">
        {animated
          ? `Save the clip to your phone's gallery, then in WhatsApp tap the sticker icon, choose Create and pick it. WhatsApp accepts clips up to about ${GALLERY_MAX_SECONDS} seconds and converts them itself.`
          : "Save the image to your phone's gallery, then in WhatsApp tap the sticker icon, choose Create and pick it."}
      </p>

      {made && file ? (
        <div className="mt-3 rounded-lg border border-line bg-surface p-3">
          <p className="text-xs font-medium text-fg">
            {FORMAT_NAMES[made.extension][0].toUpperCase() + FORMAT_NAMES[made.extension].slice(1)}{" "}
            ready · {made.width}×{made.height}
            {made.durationMs > 0 ? ` · ${formatSeconds(made.durationMs / 1000)}` : ""} ·{" "}
            {formatSize(file.size)}
          </p>
          <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            {shareable ? (
              <Button variant="primary" onClick={share} icon={<Share2 className="size-4" aria-hidden />}>
                Save or share
              </Button>
            ) : null}
            <Button
              variant={shareable ? "secondary" : "primary"}
              onClick={() => downloadBlob(file, file.name)}
              icon={<Download className="size-4" aria-hidden />}
            >
              Download .{made.extension}
            </Button>
          </div>
          {shareable ? (
            <p className="mt-2 text-xs text-muted">
              On iPhone, choose {made.extension === "mp4" ? "Save Video" : "Save Image"} in the share
              sheet to put it in Photos.
            </p>
          ) : null}
          {made.shortened ? (
            <p className="mt-2 text-xs text-warn">
              Only the first {GALLERY_MAX_SECONDS} seconds are included, because that is the longest
              clip WhatsApp&apos;s sticker maker takes.
            </p>
          ) : null}
        </div>
      ) : null}

      {working ? (
        <div className="mt-3" aria-live="polite">
          <p className="mb-2 text-xs font-medium text-fg">
            Making the {animated ? FORMAT_NAMES[gallery.format] : "PNG"}…
          </p>
          <ProgressBar
            fraction={gallery.fraction}
            label={`Making the ${animated ? FORMAT_NAMES[gallery.format] : "PNG"}`}
          />
        </div>
      ) : (
        <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          {animated && videoSupported && made?.extension !== "mp4" ? (
            <Button size="sm" onClick={() => onMake("mp4")} icon={<Film className="size-4" aria-hidden />}>
              {made ? "Make a video instead" : "Make video for phone gallery"}
            </Button>
          ) : null}
          {animated && made?.extension !== "gif" ? (
            <Button size="sm" onClick={() => onMake("gif")} icon={<ImageDown className="size-4" aria-hidden />}>
              {made ? "Make a GIF instead" : "Make GIF for phone gallery"}
            </Button>
          ) : null}
          {!animated && !made ? (
            <Button size="sm" onClick={() => onMake("gif")} icon={<ImageDown className="size-4" aria-hidden />}>
              Make PNG for phone gallery
            </Button>
          ) : null}
        </div>
      )}
      {animated && videoSupported && !made && !working ? (
        <p className="mt-2 text-xs text-muted">
          Try the video first. If Create doesn&apos;t offer it on your phone, use the GIF.
        </p>
      ) : null}
    </div>
  );
}

export function ResultCard({
  result,
  previewUrl,
  fileName,
  stale,
  inPack,
  packFull,
  onAddToPack,
  gallery,
  onMakeGallery,
}: ResultCardProps) {
  const details = result.animated
    ? `Animated · ${formatSeconds(result.durationMs / 1000)} · ${Math.round(result.fps)} fps · ${result.frameCount} frames`
    : "Still sticker";

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-5 sm:flex-row sm:items-start sm:gap-6">
        <div className="checker mx-auto size-44 shrink-0 overflow-hidden rounded-xl border border-line sm:mx-0">
          {/* A blob URL of a file made in the browser: next/image has nothing to optimise here. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={previewUrl} alt="The finished sticker" width={176} height={176} className="size-full" />
        </div>

        <div className="min-w-0 flex-1 space-y-4">
          <div>
            <h2 className="text-lg font-semibold text-fg">Your sticker is ready</h2>
            <div className="mt-2 flex flex-wrap gap-2">
              <Badge tone="good">
                <CheckCircle2 className="size-3.5" aria-hidden />
                {formatKb(result.size)} / {formatKb(result.limit)} limit
              </Badge>
              <Badge>
                {STICKER_SIZE} × {STICKER_SIZE}
              </Badge>
              <Badge>{details}</Badge>
              <Badge>{result.lossless ? "Lossless" : `Quality ${result.quality}`}</Badge>
            </div>
            {result.notes.length > 0 ? (
              <ul className="mt-2 space-y-0.5 text-xs text-muted">
                {result.notes.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
            ) : null}
          </div>

          {stale ? (
            <p className="flex items-center gap-2 rounded-lg bg-warn-soft px-3 py-2 text-xs text-warn">
              <RefreshCw className="size-3.5 shrink-0" aria-hidden />
              You changed the settings after this was made. Create the sticker again to update it.
            </p>
          ) : null}

          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            <Button
              variant="primary"
              onClick={onAddToPack}
              disabled={inPack || packFull}
              icon={<PackagePlus className="size-4" aria-hidden />}
            >
              {inPack ? "Added to pack" : packFull ? "Pack is full" : "Add to pack"}
            </Button>
            <Button
              onClick={() => downloadBlob(result.blob, `${fileName}.webp`)}
              icon={<Download className="size-4" aria-hidden />}
            >
              Download .webp
            </Button>
          </div>
          <p className="text-xs leading-5 text-muted">
            Add three or more stickers to a pack to install them in WhatsApp through the Sticker
            Maker app. The .webp on its own is for sticker apps that import files.
          </p>
        </div>
      </div>

      <GalleryExport
        animated={result.animated}
        fileName={fileName}
        gallery={gallery}
        onMake={onMakeGallery}
      />
    </div>
  );
}
