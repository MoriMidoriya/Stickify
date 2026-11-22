"use client";

import { Film, ImageIcon, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { UserError, downloadMedia, resolveLink } from "@/lib/client/api";
import { nameFromUrl, slugify } from "@/lib/client/files";
import { exportForGallery, type GalleryFormat } from "@/lib/galleryExport";
import { MediaError, loadMedia, type LoadedMedia } from "@/lib/media/loadMedia";
import {
  DEFAULT_PACK_META,
  PACK_MAX,
  addToPack,
  clearPack,
  loadPack,
  removeFromPack,
  savePackMeta,
  type PackMeta,
  type PackSticker,
} from "@/lib/pack/store";
import type { ResolvedItem } from "@/lib/shared/types";
import { killEncoderPool } from "@/lib/sticker/encoderPool";
import {
  DEFAULT_STICKER_SECONDS,
  StickerTooLargeError,
  convertToSticker,
  type ConvertProgress,
  type StickerResult,
} from "@/lib/stickerConverter";
import { Editor, type EditorSettings } from "./Editor";
import { PackTray, type PackEntry } from "./PackTray";
import { ResultCard, type GalleryState } from "./ResultCard";
import { SourceInput, type SampleLink } from "./SourceInput";
import { Button, Card, ProgressBar, cx } from "./ui";

/** Used for captions until the bundled caption font has loaded. */
const FALLBACK_CAPTION_FONT = 'Impact, "Arial Narrow", "Helvetica Neue", Arial, sans-serif';

/** Long-lived public posts and GIFs, one per supported source. */
const SAMPLES: SampleLink[] = [
  { label: "X GIF", url: "https://x.com/ObamaWhiteHouse/status/819661362888658945" },
  { label: "X video", url: "https://x.com/CaptainAmerica/status/719944021058060289" },
  { label: "Tenor GIF", url: "https://tenor.com/view/alert-siren-warning-light-gif-15160785" },
  { label: "GIPHY sticker", url: "https://giphy.com/stickers/3oKIPnyeAQ97VB0p0I" },
];

const INITIAL_SETTINGS: EditorSettings = {
  fit: "fit",
  start: 0,
  end: 0,
  fps: 15,
  topText: "",
  bottomText: "",
};

interface LoadState {
  message: string;
  /** Null while the total size is unknown. */
  fraction: number | null;
}

interface ResultState {
  sticker: StickerResult;
  url: string;
  name: string;
  /** Identifies the media and settings this sticker was made from. */
  madeFrom: string;
  /** The exact settings used, so the gallery export matches the sticker. */
  settings: EditorSettings;
  fontFamily: string;
  /** Id of the pack entry created from this sticker, once added. */
  packId: string | null;
}

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

function messageFor(error: unknown): string {
  if (error instanceof UserError || error instanceof MediaError) return error.message;
  console.error(error);
  return "Something went wrong. Please try again.";
}

function newId(): string {
  return typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

function scrollIntoView(element: HTMLElement | null): void {
  if (!element) return;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  element.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
}

export function StickerStudio() {
  const [load, setLoad] = useState<LoadState | null>(null);
  const [media, setMedia] = useState<LoadedMedia | null>(null);
  const [mediaVersion, setMediaVersion] = useState(0);
  const [choices, setChoices] = useState<ResolvedItem[]>([]);
  const [choiceIndex, setChoiceIndex] = useState(0);
  const [choiceLabel, setChoiceLabel] = useState<string | undefined>(undefined);
  const [settings, setSettings] = useState<EditorSettings>(INITIAL_SETTINGS);
  const [converting, setConverting] = useState(false);
  const [progress, setProgress] = useState<ConvertProgress | null>(null);
  const [result, setResult] = useState<ResultState | null>(null);
  const [pack, setPack] = useState<PackEntry[]>([]);
  const [packMeta, setPackMeta] = useState<PackMeta>(DEFAULT_PACK_META);
  const [captionFont, setCaptionFont] = useState(FALLBACK_CAPTION_FONT);
  const [gallery, setGallery] = useState<GalleryState>({ status: "idle" });

  const loadAbort = useRef<AbortController | null>(null);
  const convertAbort = useRef<AbortController | null>(null);
  const galleryAbort = useRef<AbortController | null>(null);
  const mediaRef = useRef<LoadedMedia | null>(null);
  const resultUrlRef = useRef<string | null>(null);
  const packRef = useRef<PackEntry[]>([]);
  const storageWarned = useRef(false);
  const editorRef = useRef<HTMLElement>(null);
  const resultRef = useRef<HTMLElement>(null);

  const exporting = gallery.status === "working";
  const busy = load !== null || converting || exporting;
  const madeFrom = JSON.stringify([mediaVersion, settings]);

  /* ----------------------------------------------------------- loading */

  function beginLoad(): AbortController {
    loadAbort.current?.abort();
    const controller = new AbortController();
    loadAbort.current = controller;
    return controller;
  }

  function finishLoad(controller: AbortController) {
    if (loadAbort.current === controller) {
      loadAbort.current = null;
      setLoad(null);
    }
  }

  function resetGallery() {
    galleryAbort.current?.abort();
    galleryAbort.current = null;
    setGallery({ status: "idle" });
  }

  function clearResult() {
    if (resultUrlRef.current) URL.revokeObjectURL(resultUrlRef.current);
    resultUrlRef.current = null;
    setResult(null);
    resetGallery();
  }

  async function openBlob(blob: Blob, name: string, controller: AbortController) {
    setLoad({ message: "Opening…", fraction: null });
    const next = await loadMedia(blob, name);
    if (controller.signal.aborted) {
      next.dispose();
      return;
    }
    mediaRef.current?.dispose();
    mediaRef.current = next;
    setMedia(next);
    setMediaVersion((version) => version + 1);
    setSettings((previous) => ({
      ...previous,
      start: 0,
      end: Math.min(next.duration, DEFAULT_STICKER_SECONDS),
      topText: "",
      bottomText: "",
    }));
    clearResult();
  }

  async function loadItem(item: ResolvedItem, controller: AbortController, label?: string) {
    setLoad({ message: "Downloading…", fraction: 0 });
    const blob = await downloadMedia(item.url, {
      signal: controller.signal,
      onProgress: ({ received, total }) =>
        setLoad({ message: "Downloading…", fraction: total ? received / total : null }),
    });
    await openBlob(blob, label || nameFromUrl(item.url), controller);
  }

  async function handleUrl(input: string) {
    if (converting || exporting) return;
    const controller = beginLoad();
    setLoad({ message: "Finding the media…", fraction: null });
    try {
      const resolved = await resolveLink(input, controller.signal);
      if (resolved.notice) toast.info(resolved.notice);
      // "Alert Siren GIF - Discover & Share GIFs" -> "Alert Siren GIF"
      const label = resolved.title?.split(" - ")[0].trim();
      setChoices(resolved.items);
      setChoiceLabel(label);
      setChoiceIndex(0);
      await loadItem(resolved.items[0], controller, label);
    } catch (error) {
      if (!isAbort(error) && !controller.signal.aborted) toast.error(messageFor(error));
    } finally {
      finishLoad(controller);
    }
  }

  async function handleChoice(index: number) {
    if (converting || exporting || index === choiceIndex) return;
    const controller = beginLoad();
    try {
      setChoiceIndex(index);
      await loadItem(choices[index], controller, choiceLabel);
    } catch (error) {
      if (!isAbort(error) && !controller.signal.aborted) toast.error(messageFor(error));
    } finally {
      finishLoad(controller);
    }
  }

  async function handleFile(file: File) {
    if (converting || exporting) return;
    const controller = beginLoad();
    setChoices([]);
    try {
      await openBlob(file, file.name, controller);
    } catch (error) {
      if (!isAbort(error) && !controller.signal.aborted) toast.error(messageFor(error));
    } finally {
      finishLoad(controller);
    }
  }

  function cancelLoad() {
    loadAbort.current?.abort();
    loadAbort.current = null;
    setLoad(null);
  }

  /* -------------------------------------------------------- converting */

  async function convert() {
    const current = mediaRef.current;
    if (!current || converting || exporting) return;

    const controller = new AbortController();
    convertAbort.current = controller;
    const snapshot = madeFrom;
    const usedSettings = settings;
    const usedFont = captionFont;
    setConverting(true);
    setProgress({ fraction: 0, message: "Starting…" });

    try {
      const sticker = await convertToSticker({
        media: current,
        style: {
          fit: settings.fit,
          topText: settings.topText,
          bottomText: settings.bottomText,
          fontFamily: captionFont,
        },
        start: settings.start,
        end: settings.end,
        fps: settings.fps,
        signal: controller.signal,
        onProgress: setProgress,
      });
      if (controller.signal.aborted) return;

      if (resultUrlRef.current) URL.revokeObjectURL(resultUrlRef.current);
      const url = URL.createObjectURL(sticker.blob);
      resultUrlRef.current = url;
      setResult({
        sticker,
        url,
        name: slugify(current.name),
        madeFrom: snapshot,
        settings: usedSettings,
        fontFamily: usedFont,
        packId: null,
      });
      resetGallery();
    } catch (error) {
      if (controller.signal.aborted || isAbort(error)) return;
      if (error instanceof StickerTooLargeError) {
        toast.error(
          "This clip is too long or detailed to fit under WhatsApp's 500 KB limit, even at the lowest quality. Shorten the trim and try again.",
          { duration: 10_000 },
        );
      } else {
        toast.error(messageFor(error));
      }
    } finally {
      if (convertAbort.current === controller) convertAbort.current = null;
      setConverting(false);
      setProgress(null);
    }
  }

  function cancelConvert() {
    convertAbort.current?.abort();
    // Stops the worker threads immediately instead of letting them finish a pass.
    killEncoderPool();
  }

  /* ----------------------------------------------------------- gallery */

  async function makeGalleryFile(format: GalleryFormat) {
    const current = mediaRef.current;
    if (!current || !result || converting || exporting) return;

    const controller = new AbortController();
    galleryAbort.current = controller;
    // Keep an earlier file on screen if this attempt fails (e.g. no video encoder).
    const previous = gallery;
    setGallery({ status: "working", format, fraction: 0 });
    try {
      const used = result.settings;
      const file = await exportForGallery({
        media: current,
        style: {
          fit: used.fit,
          topText: used.topText,
          bottomText: used.bottomText,
          fontFamily: result.fontFamily,
        },
        start: used.start,
        end: used.end,
        fps: used.fps,
        format,
        signal: controller.signal,
        onProgress: (fraction) => {
          if (!controller.signal.aborted) setGallery({ status: "working", format, fraction });
        },
      });
      if (controller.signal.aborted) return;
      setGallery({ status: "ready", file });
    } catch (error) {
      if (controller.signal.aborted || isAbort(error)) return;
      setGallery(previous.status === "ready" ? previous : { status: "idle" });
      toast.error(messageFor(error));
    } finally {
      if (galleryAbort.current === controller) galleryAbort.current = null;
    }
  }

  /* -------------------------------------------------------------- pack */

  function persist(work: Promise<void>) {
    work.catch(() => {
      if (storageWarned.current) return;
      storageWarned.current = true;
      toast.warning("This browser couldn't save the pack. It will be lost when you close the tab.");
    });
  }

  function updatePack(next: PackEntry[]) {
    packRef.current = next;
    setPack(next);
  }

  async function addResultToPack() {
    if (!result || pack.length >= PACK_MAX) return;
    const { sticker: made } = result;
    const record: PackSticker = {
      id: newId(),
      name: result.name,
      animated: made.animated,
      size: made.size,
      createdAt: Date.now(),
      webp: await made.blob.arrayBuffer(),
      tray: await made.trayIcon.arrayBuffer(),
    };
    const next = [...packRef.current, { sticker: record, url: URL.createObjectURL(made.blob) }];
    updatePack(next);
    setResult((current) => (current === result ? { ...current, packId: record.id } : current));
    persist(addToPack(record, next.map((entry) => entry.sticker.id)));
    toast.success("Added to your pack.");
  }

  function removePackEntry(id: string) {
    const removed = packRef.current.find((entry) => entry.sticker.id === id);
    if (!removed) return;
    URL.revokeObjectURL(removed.url);
    const next = packRef.current.filter((entry) => entry.sticker.id !== id);
    updatePack(next);
    persist(removeFromPack(id, next.map((entry) => entry.sticker.id)));
  }

  function clearPackEntries() {
    const ids = packRef.current.map((entry) => entry.sticker.id);
    packRef.current.forEach((entry) => URL.revokeObjectURL(entry.url));
    updatePack([]);
    persist(clearPack(ids));
  }

  function changePackMeta(next: PackMeta) {
    setPackMeta(next);
    persist(savePackMeta(next));
  }

  /* ----------------------------------------------------------- effects */

  // Always-current handlers for listeners registered once.
  const handlers = useRef({ handleUrl, handleFile });
  useEffect(() => {
    handlers.current = { handleUrl, handleFile };
  });

  // Restore the saved pack.
  useEffect(() => {
    let cancelled = false;
    loadPack()
      .then(({ stickers, meta }) => {
        if (cancelled) return;
        const entries = stickers.map((sticker) => ({
          sticker,
          url: URL.createObjectURL(new Blob([sticker.webp], { type: "image/webp" })),
        }));
        packRef.current = entries;
        setPack(entries);
        setPackMeta(meta);
      })
      .catch(() => {
        // Storage is unavailable (for example in private browsing): start with an empty tray.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Load the caption font so canvas text can use it.
  useEffect(() => {
    let cancelled = false;
    const family = getComputedStyle(document.documentElement).getPropertyValue("--font-anton").trim();
    if (!family) return;
    document.fonts
      .load(`64px ${family}`)
      .then(() => {
        if (!cancelled) setCaptionFont(`${family}, ${FALLBACK_CAPTION_FONT}`);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // Accept a link passed as ?url=... (bookmarklets, share targets), and pasted links or files.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const shared = params.get("url") ?? params.get("text");
    if (shared) void handlers.current.handleUrl(shared);

    const onPaste = (event: ClipboardEvent) => {
      const file = event.clipboardData?.files?.[0];
      if (file) {
        event.preventDefault();
        void handlers.current.handleFile(file);
        return;
      }
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) {
        return;
      }
      const text = event.clipboardData?.getData("text/plain").trim();
      if (text && /^https?:\/\//i.test(text)) {
        event.preventDefault();
        void handlers.current.handleUrl(text);
      }
    };
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, []);

  // Release everything when leaving the page.
  useEffect(() => {
    return () => {
      loadAbort.current?.abort();
      convertAbort.current?.abort();
      galleryAbort.current?.abort();
      mediaRef.current?.dispose();
      mediaRef.current = null;
      if (resultUrlRef.current) URL.revokeObjectURL(resultUrlRef.current);
      packRef.current.forEach((entry) => URL.revokeObjectURL(entry.url));
    };
  }, []);

  useEffect(() => {
    if (mediaVersion > 0) scrollIntoView(editorRef.current);
  }, [mediaVersion]);

  const resultUrl = result?.url;
  useEffect(() => {
    if (resultUrl) scrollIntoView(resultRef.current);
  }, [resultUrl]);

  /* ------------------------------------------------------------ render */

  const inPack = !!result?.packId && pack.some((entry) => entry.sticker.id === result.packId);

  return (
    <div className="space-y-5">
      <Card className="p-4 sm:p-6">
        <SourceInput busy={busy} samples={SAMPLES} onUrl={handleUrl} onFile={handleFile} />
        {load ? (
          <div className="mt-4 rounded-xl border border-line bg-surface-2/60 p-3" aria-live="polite">
            <div className="mb-2 flex items-center justify-between gap-3">
              <span className="text-sm font-medium text-fg">{load.message}</span>
              <Button size="sm" variant="ghost" onClick={cancelLoad} icon={<X className="size-4" aria-hidden />}>
                Cancel
              </Button>
            </div>
            <ProgressBar fraction={load.fraction} label={load.message} />
          </div>
        ) : null}
      </Card>

      {media ? (
        <section ref={editorRef} aria-label="Sticker editor" className="scroll-mt-4">
          <Card className="p-4 sm:p-6">
            {choices.length > 1 ? (
              <div className="mb-5">
                <p className="mb-2 text-sm font-medium text-fg">
                  This post has {choices.length} attachments
                </p>
                <div className="flex flex-wrap gap-2">
                  {choices.map((choice, index) => (
                    <button
                      key={choice.url}
                      type="button"
                      disabled={busy}
                      aria-pressed={index === choiceIndex}
                      aria-label={`Use attachment ${index + 1}`}
                      onClick={() => handleChoice(index)}
                      className={cx(
                        "relative size-16 overflow-hidden rounded-xl border-2 bg-surface-2 transition-colors disabled:opacity-50",
                        index === choiceIndex ? "border-accent" : "border-line hover:border-muted",
                      )}
                    >
                      {choice.thumbnail ? (
                        // Remote poster frame from the post; sent without a referrer.
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={choice.thumbnail}
                          alt=""
                          referrerPolicy="no-referrer"
                          className="size-full object-cover"
                        />
                      ) : choice.kind === "image" ? (
                        <ImageIcon className="m-auto size-6 text-muted" aria-hidden />
                      ) : (
                        <Film className="m-auto size-6 text-muted" aria-hidden />
                      )}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}

            <Editor
              media={media}
              settings={settings}
              fontFamily={captionFont}
              converting={converting}
              locked={exporting}
              progress={progress}
              onChange={(patch) => setSettings((previous) => ({ ...previous, ...patch }))}
              onConvert={convert}
              onCancel={cancelConvert}
            />
          </Card>
        </section>
      ) : null}

      {result ? (
        <section ref={resultRef} aria-label="Finished sticker" className="scroll-mt-4">
          <Card className="p-4 sm:p-6">
            <ResultCard
              result={result.sticker}
              previewUrl={result.url}
              fileName={result.name}
              stale={result.madeFrom !== madeFrom}
              inPack={inPack}
              packFull={pack.length >= PACK_MAX}
              onAddToPack={addResultToPack}
              gallery={gallery}
              onMakeGallery={makeGalleryFile}
            />
          </Card>
        </section>
      ) : null}

      {pack.length > 0 ? (
        <section aria-label="Sticker pack">
          <Card className="p-4 sm:p-6">
            <PackTray
              entries={pack}
              meta={packMeta}
              onMetaChange={changePackMeta}
              onRemove={removePackEntry}
              onClear={clearPackEntries}
            />
          </Card>
        </section>
      ) : null}
    </div>
  );
}
