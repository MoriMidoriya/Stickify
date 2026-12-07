"use client";

import {
  CheckCircle2,
  Download,
  Film,
  ImageDown,
  Loader2,
  Music2,
  PackagePlus,
  RefreshCw,
  Share2,
  Volume2,
} from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { canShareFile, downloadBlob, formatKb, formatSeconds, shareFile } from "@/lib/client/files";
import {
  GALLERY_MAX_SECONDS,
  canMakeVideo,
  type GalleryFile,
  type GalleryFormat,
} from "@/lib/galleryExport";
import { encodeSoundFile } from "@/lib/sound/encode";
import { STICKER_SIZE } from "@/lib/sticker/render";
import type { StickerResult } from "@/lib/stickerConverter";
import { SendToWhatsApp } from "./SendToWhatsApp";
import { Button, ProgressBar } from "./ui";

export type GalleryState =
  | { status: "idle" }
  | { status: "working"; format: GalleryFormat; fraction: number }
  | { status: "ready"; file: GalleryFile };

/** Whether this sticker is in the pack, and whether the pack has this version of it. */
export type PackLink = "none" | "outdated" | "current";

interface ResultCardProps {
  result: StickerResult;
  /** Object URL of the sticker, for the preview image. */
  previewUrl: string;
  /** File name without extension. */
  fileName: string;
  /** True when the editor settings changed after this sticker was made. */
  stale: boolean;
  /** The sticker's finished sound, or null for a silent sticker. */
  sound: AudioBuffer | null;
  pack: PackLink;
  packFull: boolean;
  /** Add the sticker to the pack, or replace the version that is already there. */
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

function NumberedStep({ number, children }: { number: number; children: ReactNode }) {
  return (
    <li className="flex gap-2.5">
      <span className="mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-accent-soft text-[11px] font-semibold text-accent">
        {number}
      </span>
      <span>{children}</span>
    </li>
  );
}

/** Saves the sticker's sound on its own, for WhatsApp's "import audio" option. */
function SoundOnlyButton({ sound, fileName }: { sound: AudioBuffer; fileName: string }) {
  const [busy, setBusy] = useState(false);

  async function download() {
    setBusy(true);
    try {
      const file = await encodeSoundFile(sound);
      downloadBlob(file.blob, `${fileName}-sound.${file.extension}`);
      if (file.extension === "wav") {
        toast.info("This browser can't make an .m4a file, so the sound was saved as a .wav instead.");
      }
    } catch {
      toast.error("Couldn't save the sound. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button
      size="sm"
      onClick={download}
      disabled={busy}
      icon={
        busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Music2 className="size-4" aria-hidden />
      }
    >
      Download sound only (.m4a)
    </Button>
  );
}

/**
 * The "phone gallery" route: a clip (or PNG) for WhatsApp's own sticker maker.
 * For a sticker with sound this is the main route, because that sticker maker
 * is the only way to attach sound today.
 */
function GalleryExport({
  animated,
  fileName,
  sound,
  gallery,
  onMake,
}: {
  animated: boolean;
  fileName: string;
  sound: AudioBuffer | null;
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
  const workingName =
    gallery.status !== "working"
      ? ""
      : gallery.format === "mp4"
        ? sound
          ? "clip with sound"
          : "video"
        : animated
          ? "GIF"
          : "PNG";

  async function share() {
    if (!file) return;
    try {
      await shareFile(file);
    } catch {
      toast.error("Sharing didn't work on this device. Use Download instead.");
    }
  }

  return (
    <div
      className={
        sound
          ? "rounded-xl border border-accent/40 bg-accent-soft/40 p-3.5"
          : "rounded-xl border border-line bg-surface-2/50 p-3.5"
      }
    >
      {sound ? (
        <>
          <p className="flex items-center gap-2 text-sm font-semibold text-fg">
            <Volume2 className="size-4 text-accent" aria-hidden />
            Send it as a sound sticker
          </p>
          <p className="mt-1 text-xs leading-5 text-muted">
            WhatsApp only attaches sound in its own sticker maker. Make a short clip that carries your
            sound ({formatSeconds(Math.min(sound.duration, animated ? GALLERY_MAX_SECONDS : sound.duration))}),
            then let WhatsApp turn it into the sticker.
          </p>
        </>
      ) : (
        <>
          <p className="text-sm font-medium text-fg">No sticker app? Use WhatsApp&apos;s own sticker maker</p>
          <p className="mt-1 text-xs leading-5 text-muted">
            {animated
              ? `Save the clip to your phone's gallery, then in WhatsApp tap the sticker icon, choose Create and pick it. WhatsApp accepts clips up to about ${GALLERY_MAX_SECONDS} seconds and converts them itself.`
              : "Save the image to your phone's gallery, then in WhatsApp tap the sticker icon, choose Create and pick it."}
          </p>
        </>
      )}

      {made && file ? (
        <div className="mt-3 rounded-lg border border-line bg-surface p-3">
          <p className="text-xs font-medium text-fg">
            {made.hasSound
              ? "Clip with sound"
              : FORMAT_NAMES[made.extension][0].toUpperCase() + FORMAT_NAMES[made.extension].slice(1)}{" "}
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
          {sound && !made.hasSound ? (
            <p className="mt-2 text-xs text-warn">
              This {FORMAT_NAMES[made.extension]} is silent. Download the sound on its own below and
              add it in WhatsApp&apos;s sticker maker with its import audio option.
            </p>
          ) : null}
        </div>
      ) : null}

      {working ? (
        <div className="mt-3" aria-live="polite">
          <p className="mb-2 text-xs font-medium text-fg">Making the {workingName}…</p>
          <ProgressBar fraction={gallery.fraction} label={`Making the ${workingName}`} />
        </div>
      ) : (
        <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          {sound && videoSupported && !made?.hasSound ? (
            <Button
              variant={made ? "secondary" : "primary"}
              size={made ? "sm" : "md"}
              onClick={() => onMake("mp4")}
              icon={<Film className="size-4" aria-hidden />}
            >
              Make clip with sound
            </Button>
          ) : null}
          {!sound && animated && videoSupported && made?.extension !== "mp4" ? (
            <Button size="sm" onClick={() => onMake("mp4")} icon={<Film className="size-4" aria-hidden />}>
              {made ? "Make a video instead" : "Make video for phone gallery"}
            </Button>
          ) : null}
          {animated && made?.extension !== "gif" ? (
            <Button size="sm" onClick={() => onMake("gif")} icon={<ImageDown className="size-4" aria-hidden />}>
              {made ? "Make a GIF instead" : sound ? "Make a silent GIF" : "Make GIF for phone gallery"}
            </Button>
          ) : null}
          {!animated && made?.extension !== "png" ? (
            <Button size="sm" onClick={() => onMake("gif")} icon={<ImageDown className="size-4" aria-hidden />}>
              {sound ? "Make a silent PNG" : "Make PNG for phone gallery"}
            </Button>
          ) : null}
          {sound ? <SoundOnlyButton sound={sound} fileName={fileName} /> : null}
        </div>
      )}

      {sound ? (
        <>
          {!videoSupported ? (
            <p className="mt-2 text-xs text-warn">
              This browser can&apos;t make a video. Make the {animated ? "GIF" : "PNG"}, download the sound
              on its own, and add the sound in WhatsApp in step 3.
            </p>
          ) : null}
          <ol className="mt-3 space-y-1.5 text-xs leading-5 text-fg">
            <NumberedStep number={1}>
              Save the clip to your phone&apos;s gallery. On iPhone choose <strong>Save or share</strong>,
              then <strong>Save Video</strong>.
            </NumberedStep>
            <NumberedStep number={2}>
              In WhatsApp open a chat, tap the sticker icon, then <strong>Create</strong>, and pick the
              clip.
            </NumberedStep>
            <NumberedStep number={3}>
              Tap the <strong>audio button</strong> at the top and keep the{" "}
              <strong>original audio</strong>. If it offers to import a file instead, pick the
              sound-only file.
            </NumberedStep>
            <NumberedStep number={4}>
              Send it. Tap the sticker in the chat and choose <strong>Add to Favorites</strong> to keep
              it.
            </NumberedStep>
          </ol>
          <p className="mt-2 text-xs leading-5 text-muted">
            WhatsApp is still rolling sound stickers out, so the audio button may not be on your phone
            yet. The .webp file and sticker packs are silent for now: WhatsApp hasn&apos;t opened sound
            to sticker apps.
          </p>
        </>
      ) : animated && videoSupported && !made && !working ? (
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
  sound,
  pack,
  packFull,
  onAddToPack,
  gallery,
  onMakeGallery,
}: ResultCardProps) {
  const details = result.animated
    ? `Animated · ${formatSeconds(result.durationMs / 1000)} · ${Math.round(result.fps)} fps · ${result.frameCount} frames`
    : "Still sticker";

  const galleryExport = (
    <GalleryExport
      animated={result.animated}
      fileName={fileName}
      sound={sound}
      gallery={gallery}
      onMake={onMakeGallery}
    />
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-5 sm:flex-row sm:items-start sm:gap-6">
        <div className="checker relative mx-auto size-44 shrink-0 overflow-hidden rounded-xl border border-line sm:mx-0">
          {/* A blob URL of a file made in the browser: next/image has nothing to optimise here. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={previewUrl} alt="The finished sticker" width={176} height={176} className="size-full" />
          {sound ? (
            <span
              className="absolute bottom-1.5 left-1.5 inline-flex size-7 items-center justify-center rounded-full bg-black/55 text-white"
              title="This sticker has sound"
            >
              <Volume2 className="size-3.5" aria-hidden />
              <span className="sr-only">This sticker has sound</span>
            </span>
          ) : null}
        </div>

        <div className="min-w-0 flex-1 space-y-4">
          <div>
            <h2 className="text-lg font-semibold text-fg">
              {sound ? "Your sound sticker is ready" : "Your sticker is ready"}
            </h2>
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
              {sound ? (
                <Badge>
                  <Volume2 className="size-3.5" aria-hidden />
                  {formatSeconds(sound.duration)} of sound
                </Badge>
              ) : null}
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
              variant={sound ? "secondary" : "primary"}
              onClick={onAddToPack}
              disabled={pack === "current" || (pack === "none" && packFull)}
              icon={
                pack === "outdated" ? (
                  <RefreshCw className="size-4" aria-hidden />
                ) : (
                  <PackagePlus className="size-4" aria-hidden />
                )
              }
            >
              {pack === "current"
                ? "In your pack"
                : pack === "outdated"
                  ? "Update in pack"
                  : packFull
                    ? "Pack is full"
                    : "Add to pack"}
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
            {sound ? " Both are silent: the sound is sent with the clip below." : ""}
          </p>
        </div>
      </div>

      {/* With sound, the clip is the way to send it, so it comes first. */}
      {sound ? galleryExport : null}

      <SendToWhatsApp stickers={[{ id: "result", webp: result.blob }]} noun="this sticker" />

      {sound ? null : galleryExport}
    </div>
  );
}
