"use client";

import { Film, FolderOpen, ImageIcon, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { UserError, downloadMedia, resolveLink } from "@/lib/client/api";
import { formatKb, nameFromUrl, slugify } from "@/lib/client/files";
import type { GifResult } from "@/lib/client/gifs";
import { downloadSound, lookupSound } from "@/lib/client/sounds";
import { fetchTelegramSet, parseTelegramSetLink } from "@/lib/client/telegram";
import { storeToken } from "@/lib/client/whatsappBot";
import { exportForGallery, type GalleryFormat } from "@/lib/galleryExport";
import { MediaError, loadMedia, type LoadedMedia } from "@/lib/media/loadMedia";
import { isAudioFile } from "@/lib/media/sniff";
import { PACK_MAX } from "@/lib/pack/store";
import { rebuildProject } from "@/lib/project/restore";
import type { LoadedProject } from "@/lib/project/store";
import { stickerStyle, type PictureSettings, type StickerProject } from "@/lib/project/types";
import { LIBRARY_NAME, parseLibraryLink } from "@/lib/shared/sounds";
import type { ResolvedItem, TelegramSetSuccess } from "@/lib/shared/types";
import { renderProjectMix } from "@/lib/sound/clip";
import { encodeSoundFile } from "@/lib/sound/encode";
import { SoundError } from "@/lib/sound/source";
import { killEncoderPool } from "@/lib/sticker/encoderPool";
import {
  STATIC_LIMIT_BYTES,
  StickerTooLargeError,
  convertToSticker,
  type ConvertProgress,
  type StickerResult,
} from "@/lib/stickerConverter";
import { Editor } from "./Editor";
import { PackTray } from "./PackTray";
import { RecentStickers } from "./RecentStickers";
import { ResultCard, type GalleryState, type PackLink } from "./ResultCard";
import { SourceInput, type SampleLink } from "./SourceInput";
import { TelegramSetImporter } from "./TelegramSetImporter";
import { Button, Card, ProgressBar, cx } from "./ui";
import { usePack } from "./usePack";
import { useProjects } from "./useProjects";
import { useStickerProject } from "./useStickerProject";

/** Used for captions until the bundled caption font has loaded. */
const FALLBACK_CAPTION_FONT = 'Impact, "Arial Narrow", "Helvetica Neue", Arial, sans-serif';

/** Long-lived public posts and GIFs, one per supported source. */
const SAMPLES: SampleLink[] = [
  { label: "X GIF", url: "https://x.com/ObamaWhiteHouse/status/819661362888658945" },
  { label: "X video", url: "https://x.com/CaptainAmerica/status/719944021058060289" },
  { label: "Tenor GIF", url: "https://tenor.com/view/alert-siren-warning-light-gif-15160785" },
  { label: "GIPHY sticker", url: "https://giphy.com/stickers/3oKIPnyeAQ97VB0p0I" },
];

const SOURCE_FILES =
  "image/gif,image/webp,image/png,image/jpeg,video/mp4,video/webm,video/quicktime,.gif,.webp,.png,.jpg,.jpeg,.mp4,.m4v,.webm,.mov,.tgs";

interface LoadState {
  message: string;
  /** Null while the total size is unknown. */
  fraction: number | null;
}

interface ResultState {
  sticker: StickerResult;
  url: string;
  name: string;
  /** Identify the picture and the sound this result was made from. */
  pictureKey: string;
  soundKey: string;
  /** The exact settings used, so the gallery export matches the sticker. */
  settings: PictureSettings;
  fontFamily: string;
  /** The sticker's finished sound, or null for a silent sticker. */
  sound: AudioBuffer | null;
  /** Id of the pack entry holding this exact sticker, once added. */
  packId: string | null;
}

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

function messageFor(error: unknown): string {
  if (error instanceof UserError || error instanceof MediaError || error instanceof SoundError) {
    return error.message;
  }
  console.error(error);
  return "Something went wrong. Please try again.";
}

function scrollIntoView(element: HTMLElement | null): void {
  if (!element) return;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  element.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
}

function withoutExtension(name: string): string {
  return name.replace(/\.[a-z0-9]{2,5}$/i, "") || name;
}

/** A well-known animated set, offered as a sample when Telegram import is switched on. */
const TELEGRAM_SAMPLE: SampleLink = { label: "Telegram set", url: "https://t.me/addstickers/HotCherry" };

interface StickerStudioProps {
  /** Whether the server has a Telegram bot token, i.e. sticker set links will work. */
  telegramEnabled: boolean;
  /** Whether searching Myinstants from this site is switched on. */
  soundLibraryEnabled: boolean;
}

export function StickerStudio({ telegramEnabled, soundLibraryEnabled }: StickerStudioProps) {
  const [load, setLoad] = useState<LoadState | null>(null);
  const [media, setMedia] = useState<LoadedMedia | null>(null);
  const [mediaVersion, setMediaVersion] = useState(0);
  const [choices, setChoices] = useState<ResolvedItem[]>([]);
  const [choiceIndex, setChoiceIndex] = useState(0);
  const [choiceLabel, setChoiceLabel] = useState<string | undefined>(undefined);
  const [converting, setConverting] = useState(false);
  const [progress, setProgress] = useState<ConvertProgress | null>(null);
  const [result, setResult] = useState<ResultState | null>(null);
  const [captionFont, setCaptionFont] = useState(FALLBACK_CAPTION_FONT);
  const [gallery, setGallery] = useState<GalleryState>({ status: "idle" });
  const [telegramSet, setTelegramSet] = useState<TelegramSetSuccess | null>(null);
  /** True while a Telegram set is being converted in bulk. */
  const [batchRunning, setBatchRunning] = useState(false);
  /** The saved project behind the open sticker, once it has one. */
  const [projectId, setProjectId] = useState<string | null>(null);
  /** A saved sticker whose source file was too large to keep and must be picked again. */
  const [needsSource, setNeedsSource] = useState<LoadedProject | null>(null);

  const studio = useStickerProject();
  const { project } = studio;
  const pack = usePack();
  const projects = useProjects(pack.entries.flatMap((entry) => entry.sticker.projectId ?? []));

  const loadAbort = useRef<AbortController | null>(null);
  const convertAbort = useRef<AbortController | null>(null);
  const galleryAbort = useRef<AbortController | null>(null);
  const mediaRef = useRef<LoadedMedia | null>(null);
  const resultUrlRef = useRef<string | null>(null);
  const editorRef = useRef<HTMLElement>(null);
  const resultRef = useRef<HTMLElement>(null);
  const telegramRef = useRef<HTMLElement>(null);
  const sourceInput = useRef<HTMLInputElement>(null);
  /** Set while restoring the last sticker after a reload, which shouldn't scroll the page. */
  const quietOpen = useRef(false);

  const exporting = gallery.status === "working";
  // The frame encoder is shared, so only one of these may run at a time.
  const engineBusy = converting || exporting || batchRunning;
  const busy = load !== null || engineBusy;
  // A sound-only change must not make the picture look out of date, and the other way round.
  const pictureKey = JSON.stringify([mediaVersion, project.picture]);
  const soundKey = JSON.stringify([
    mediaVersion,
    project.animated ? [project.picture.start, project.picture.end] : null,
    project.sound,
  ]);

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

  /** Open a file in the editor: a new one, or (with `saved`) the source of a saved sticker. */
  async function openBlob(blob: Blob, name: string, controller: AbortController, saved?: LoadedProject) {
    setLoad({ message: "Opening…", fraction: null });
    const next = await loadMedia(blob, name);
    let restored: StickerProject | null = null;
    if (saved && !controller.signal.aborted) restored = await rebuildProject(saved, next);
    if (controller.signal.aborted) {
      next.dispose();
      return;
    }
    mediaRef.current?.dispose();
    mediaRef.current = next;
    setMedia(next);
    setMediaVersion((version) => version + 1);
    if (saved && restored) {
      studio.restore(restored);
      projects.adopt(saved.record.id);
      setProjectId(saved.record.id);
    } else {
      studio.open(next);
      setProjectId(projects.begin(next, blob));
    }
    setNeedsSource(null);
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
    if (engineBusy) return;

    // A link to a sound on Myinstants is added to the open sticker, not opened as one.
    const soundSlug = parseLibraryLink(input);
    if (soundSlug) {
      await addSoundFromLink(soundSlug);
      return;
    }

    const controller = beginLoad();

    // A Telegram sticker set is a whole collection, handled by its own picker.
    const telegramName = parseTelegramSetLink(input);
    if (telegramName) {
      setLoad({ message: "Opening the Telegram set…", fraction: null });
      try {
        const set = await fetchTelegramSet(telegramName, controller.signal);
        if (!controller.signal.aborted) setTelegramSet(set);
      } catch (error) {
        if (!isAbort(error) && !controller.signal.aborted) toast.error(messageFor(error));
      } finally {
        finishLoad(controller);
      }
      return;
    }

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

  /** Open a GIF picked from the built-in search. Its file comes straight from GIPHY. */
  async function handleGif(gif: GifResult) {
    if (engineBusy) return;
    const controller = beginLoad();
    setChoices([]);
    try {
      await loadItem(gif.media, controller, gif.title);
    } catch (error) {
      if (!isAbort(error) && !controller.signal.aborted) toast.error(messageFor(error));
    } finally {
      finishLoad(controller);
    }
  }

  async function handleChoice(index: number) {
    if (engineBusy || index === choiceIndex) return;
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

  async function handleFile(file: Blob, name?: string) {
    if (engineBusy) return;
    const fileName = name ?? (file instanceof File ? file.name : "sticker");

    // A dropped or pasted audio file becomes the sticker's sound.
    const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
    if (isAudioFile(head, file.type, fileName)) {
      await addSoundFromFile(file, fileName);
      return;
    }

    const controller = beginLoad();
    setChoices([]);
    try {
      await openBlob(file, fileName, controller);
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

  /* ------------------------------------------------------------- sound */

  async function addSoundFromFile(file: Blob, fileName: string) {
    if (!mediaRef.current) {
      toast.info("That's a sound file. Open a GIF, video or image first, then add the sound to it.");
      return;
    }
    if (await studio.addSound(file, withoutExtension(fileName), "file")) {
      toast.success("Sound added to the sticker.");
      scrollIntoView(editorRef.current);
    }
  }

  async function addSoundFromLink(slug: string) {
    if (!mediaRef.current) {
      toast.info(`That's a ${LIBRARY_NAME} sound. Open a GIF, video or image first, then paste the link again.`);
      return;
    }
    if (!soundLibraryEnabled) {
      toast.info(
        `Adding ${LIBRARY_NAME} sounds by link is switched off on this site. Download the MP3 there and add it with Audio file.`,
      );
      return;
    }
    const pending = toast.loading("Getting the sound…");
    try {
      const item = await lookupSound(slug);
      const blob = await downloadSound(item);
      const added = await studio.addSound(blob, item.name, "library", {
        provider: "myinstants",
        name: item.name,
        pageUrl: item.pageUrl,
      });
      if (added) {
        toast.success(`Added “${item.name}” to the sticker.`, { id: pending });
        scrollIntoView(editorRef.current);
      } else {
        toast.dismiss(pending);
      }
    } catch (error) {
      toast.error(messageFor(error), { id: pending });
    }
  }

  /* ---------------------------------------------------- saved stickers */

  /** Reopen a saved sticker with its source, settings and added sound. */
  async function reopenProject(id: string, quiet = false) {
    if (engineBusy) return;
    const controller = beginLoad();
    setLoad({ message: "Opening your sticker…", fraction: null });
    try {
      const saved = await projects.load(id);
      if (controller.signal.aborted) return;
      if (!saved) {
        if (!quiet) toast.error("That sticker is no longer saved on this device.");
        return;
      }
      if (!saved.source) {
        // After a reload nobody asked for it, so don't nag about a missing file.
        if (!quiet) setNeedsSource(saved);
        return;
      }
      setChoices([]);
      quietOpen.current = quiet;
      await openBlob(saved.source, saved.record.source.name, controller, saved);
    } catch (error) {
      quietOpen.current = false;
      if (!quiet && !isAbort(error) && !controller.signal.aborted) toast.error(messageFor(error));
    } finally {
      finishLoad(controller);
    }
  }

  /** The user picked the original file of a saved sticker whose source wasn't kept. */
  async function supplySource(file: File) {
    const saved = needsSource;
    if (!saved || engineBusy) return;
    const controller = beginLoad();
    setChoices([]);
    try {
      await openBlob(file, file.name, controller, saved);
    } catch (error) {
      if (!isAbort(error) && !controller.signal.aborted) toast.error(messageFor(error));
    } finally {
      finishLoad(controller);
    }
  }

  function deleteProject(id: string) {
    if (id === projectId) setProjectId(null);
    if (needsSource?.record.id === id) setNeedsSource(null);
    void projects.remove(id);
  }

  /* -------------------------------------------------------- converting */

  async function convert() {
    const current = mediaRef.current;
    if (!current || engineBusy) return;

    const controller = new AbortController();
    convertAbort.current = controller;
    const used = project;
    const usedFont = captionFont;
    const keys = { pictureKey, soundKey };
    const savedAs = projectId;
    // Only the sound changed: keep the picture that was already made.
    const kept = result && result.pictureKey === pictureKey ? result : null;
    setConverting(true);
    setProgress({ fraction: kept ? 0.5 : 0, message: kept ? "Mixing the sound…" : "Starting…" });

    try {
      const sticker =
        kept?.sticker ??
        (await convertToSticker({
          media: current,
          style: stickerStyle(used.picture, usedFont),
          start: used.picture.start,
          end: used.picture.end,
          fps: used.picture.fps,
          signal: controller.signal,
          onProgress: setProgress,
        }));
      if (controller.signal.aborted) return;

      let sound: AudioBuffer | null = null;
      try {
        sound = await renderProjectMix({
          media: current,
          start: used.picture.start,
          end: used.picture.end,
          sound: used.sound,
          clips: used.clips,
        });
      } catch (error) {
        console.error(error);
        toast.error("The sticker was made, but its sound couldn't be mixed. Try adding the sound again.");
      }
      if (controller.signal.aborted) return;

      let url = kept?.url;
      if (!url) {
        if (resultUrlRef.current) URL.revokeObjectURL(resultUrlRef.current);
        url = URL.createObjectURL(sticker.blob);
        resultUrlRef.current = url;
      }
      setResult({
        sticker,
        url,
        name: slugify(current.name),
        ...keys,
        settings: used.picture,
        fontFamily: usedFont,
        sound,
        packId: null,
      });
      resetGallery();
      if (savedAs) projects.finish(savedAs, used, sticker.blob, sound !== null);
    } catch (error) {
      if (controller.signal.aborted || isAbort(error)) return;
      if (error instanceof StickerTooLargeError) {
        // Only reached once compressing harder and dropping frames wasn't enough either.
        const limit = formatKb(error.limit);
        toast.error(
          error.limit === STATIC_LIMIT_BYTES
            ? `This picture is too detailed to fit under WhatsApp's ${limit} limit for still stickers. Zoom it out and try again.`
            : `Even at the lowest quality and frame rate, this clip is too long or busy to fit under WhatsApp's ${limit} limit. Shorten the trim or zoom the picture out, then try again.`,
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
    if (!current || !result || engineBusy) return;

    const controller = new AbortController();
    galleryAbort.current = controller;
    // Keep an earlier file on screen if this attempt fails (e.g. no video encoder).
    const previous = gallery;
    setGallery({ status: "working", format, fraction: 0 });
    try {
      const used = result.settings;
      const file = await exportForGallery({
        media: current,
        style: stickerStyle(used, result.fontFamily),
        start: used.start,
        end: used.end,
        fps: used.fps,
        format,
        sound: result.sound,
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
      toast.error(messageFor(error), { duration: 9000 });
    } finally {
      if (galleryAbort.current === controller) galleryAbort.current = null;
    }
  }

  /* -------------------------------------------------------------- pack */

  /** The pack sticker made from the open project, if there is one. */
  const packEntry = projectId
    ? pack.entries.find((entry) => entry.sticker.projectId === projectId)
    : undefined;
  const packLink: PackLink =
    result?.packId && pack.entries.some((entry) => entry.sticker.id === result.packId)
      ? "current"
      : packEntry
        ? "outdated"
        : "none";

  async function addResultToPack() {
    if (!result) return;
    // The sound is kept with the pack sticker; a failure here only means the sticker goes in silent.
    const sound = result.sound ? await encodeSoundFile(result.sound).catch(() => null) : null;
    const extra = { projectId: projectId ?? undefined, sound };

    if (packEntry && (await pack.replace(packEntry.sticker.id, result.sticker, result.name, extra))) {
      const id = packEntry.sticker.id;
      setResult((current) => (current === result ? { ...current, packId: id } : current));
      toast.success("Updated in your pack.");
      return;
    }
    const id = await pack.add(result.sticker, result.name, undefined, extra);
    if (id === null) {
      toast.info(`The pack is full. WhatsApp packs hold ${PACK_MAX} stickers.`);
      return;
    }
    setResult((current) => (current === result ? { ...current, packId: id } : current));
    toast.success("Added to your pack.");
  }

  /* ----------------------------------------------------------- effects */

  // Always-current handlers for listeners and timers registered once.
  const handlers = useRef({ handleUrl, handleFile, reopenProject, autosave: projects.autosave, lastOpen: projects.lastOpen });
  useEffect(() => {
    handlers.current = {
      handleUrl,
      handleFile,
      reopenProject,
      autosave: projects.autosave,
      lastOpen: projects.lastOpen,
    };
  });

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

    // Returning from WhatsApp through the connect link: keep the token, drop it from the URL.
    const whatsappToken = params.get("wa");
    if (whatsappToken) {
      if (storeToken(whatsappToken)) {
        toast.success("WhatsApp connected for 24 hours. Send your stickers from here.", { duration: 8000 });
      } else {
        toast.error("That WhatsApp link has expired. Message the Stickify number again for a new one.");
      }
      // Remove only the token, so a shared link in the same URL still loads.
      params.delete("wa");
      const rest = params.toString();
      window.history.replaceState(null, "", window.location.pathname + (rest ? `?${rest}` : ""));
    }

    let cancelled = false;
    const shared = params.get("url") ?? params.get("text");
    if (shared) {
      void handlers.current.handleUrl(shared);
    } else {
      // Nothing was shared: pick up the sticker that was open before the reload.
      void handlers.current.lastOpen().then((id) => {
        if (id && !cancelled && !mediaRef.current && !loadAbort.current) {
          void handlers.current.reopenProject(id, true);
        }
      });
    }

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
      if (text && /^(https?|tg):\/\//i.test(text)) {
        event.preventDefault();
        void handlers.current.handleUrl(text);
      }
    };
    document.addEventListener("paste", onPaste);
    return () => {
      cancelled = true;
      document.removeEventListener("paste", onPaste);
    };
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
    };
  }, []);

  // Save the settings shortly after each change, so a reload restores the open sticker.
  useEffect(() => {
    if (!projectId) return;
    const timer = setTimeout(() => handlers.current.autosave(projectId, project), 500);
    return () => clearTimeout(timer);
  }, [projectId, project]);

  useEffect(() => {
    if (mediaVersion === 0) return;
    if (quietOpen.current) {
      quietOpen.current = false;
      return;
    }
    scrollIntoView(editorRef.current);
  }, [mediaVersion]);

  const resultUrl = result?.url;
  useEffect(() => {
    if (resultUrl) scrollIntoView(resultRef.current);
  }, [resultUrl]);

  useEffect(() => {
    if (telegramSet) scrollIntoView(telegramRef.current);
  }, [telegramSet]);

  /* ------------------------------------------------------------ render */

  const editable = new Set(projects.recent.map((entry) => entry.record.id));

  return (
    <div className="space-y-5">
      <Card className="p-4 sm:p-6">
        <SourceInput
          busy={busy}
          samples={telegramEnabled ? [...SAMPLES, TELEGRAM_SAMPLE] : SAMPLES}
          telegramEnabled={telegramEnabled}
          onUrl={handleUrl}
          onFile={handleFile}
          onGif={handleGif}
        />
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

        {needsSource && !load ? (
          <div className="mt-4 rounded-xl border border-line bg-warn-soft p-3">
            <p className="text-sm font-medium text-fg">
              Choose the original file to keep editing “{needsSource.record.name}”
            </p>
            <p className="mt-1 text-xs leading-5 text-muted">
              Its settings and sound are saved, but the file itself ({needsSource.record.source.name}) was
              too large to keep on this device.
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="primary"
                disabled={busy}
                onClick={() => sourceInput.current?.click()}
                icon={<FolderOpen className="size-4" aria-hidden />}
              >
                Choose the file
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setNeedsSource(null)}>
                Not now
              </Button>
            </div>
            <input
              ref={sourceInput}
              type="file"
              accept={SOURCE_FILES}
              className="sr-only"
              tabIndex={-1}
              aria-label="Choose the original file of this sticker"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void supplySource(file);
                event.target.value = "";
              }}
            />
          </div>
        ) : null}
      </Card>

      {telegramSet ? (
        <section ref={telegramRef} aria-label="Telegram sticker set" className="scroll-mt-4">
          <Card className="p-4 sm:p-6">
            <TelegramSetImporter
              // A different set gets a fresh picker (selection, progress).
              key={telegramSet.name}
              set={telegramSet}
              fontFamily={captionFont}
              room={pack.room}
              disabled={converting || exporting || load !== null}
              onAdd={pack.add}
              onEdit={handleFile}
              onBusyChange={setBatchRunning}
              onClose={() => setTelegramSet(null)}
            />
          </Card>
        </section>
      ) : null}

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
              // A different file gets a fresh editor: no recording or sound preview carries over.
              key={mediaVersion}
              media={media}
              project={project}
              fontFamily={captionFont}
              converting={converting}
              locked={exporting || batchRunning}
              progress={progress}
              addingSound={studio.addingSound}
              libraryEnabled={soundLibraryEnabled}
              onChange={studio.changePicture}
              onLayer={studio.changeLayer}
              onRemoveLayer={studio.removeLayer}
              onEvenLoudness={studio.setEvenLoudness}
              onAddSound={studio.addSound}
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
              stale={result.pictureKey !== pictureKey || result.soundKey !== soundKey}
              sound={result.sound}
              pack={packLink}
              packFull={pack.room <= 0}
              onAddToPack={addResultToPack}
              gallery={gallery}
              onMakeGallery={makeGalleryFile}
            />
          </Card>
        </section>
      ) : null}

      {pack.entries.length > 0 ? (
        <section aria-label="Sticker pack">
          <Card className="p-4 sm:p-6">
            <PackTray
              entries={pack.entries}
              meta={pack.meta}
              editable={editable}
              busy={busy}
              onMetaChange={pack.changeMeta}
              onEdit={(id) => void reopenProject(id)}
              onRemove={pack.remove}
              onClear={pack.clear}
            />
          </Card>
        </section>
      ) : null}

      {projects.recent.length > 0 ? (
        <section aria-label="Recent stickers">
          <Card className="p-4 sm:p-6">
            <RecentStickers
              stickers={projects.recent}
              openId={projectId}
              busy={busy}
              onOpen={(id) => void reopenProject(id)}
              onDelete={deleteProject}
            />
          </Card>
        </section>
      ) : null}
    </div>
  );
}
