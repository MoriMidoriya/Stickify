"use client";

import { ArrowRight, ClipboardPaste, Loader2, Search, Upload } from "lucide-react";
import { useRef, useState, type DragEvent, type FormEvent } from "react";
import { toast } from "sonner";
import { gifSearchEnabled, type GifResult } from "@/lib/client/gifs";
import { GifSearch } from "./GifSearch";
import { Button, cx } from "./ui";

export interface SampleLink {
  label: string;
  url: string;
}

interface SourceInputProps {
  busy: boolean;
  samples: SampleLink[];
  /** Whether Telegram sticker set links work on this site (it needs a bot token). */
  telegramEnabled: boolean;
  onUrl: (url: string) => void;
  onFile: (file: File) => void;
  /** A GIF picked from the built-in search. */
  onGif: (gif: GifResult) => void;
}

const ACCEPTED_FILES =
  "image/gif,image/webp,image/png,image/jpeg,video/mp4,video/webm,video/quicktime,.gif,.webp,.png,.jpg,.jpeg,.mp4,.m4v,.webm,.mov,.tgs";

export function SourceInput({ busy, samples, telegramEnabled, onUrl, onFile, onGif }: SourceInputProps) {
  const [value, setValue] = useState("");
  const [dragging, setDragging] = useState(false);
  const [gifSearchOpen, setGifSearchOpen] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  function submit(event: FormEvent) {
    event.preventDefault();
    const url = value.trim();
    if (!url) {
      toast.error("Paste a link first.");
      return;
    }
    onUrl(url);
  }

  async function pasteFromClipboard() {
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (!text) {
        toast.error("Your clipboard is empty.");
        return;
      }
      setValue(text);
      onUrl(text);
    } catch {
      toast.error("Couldn't read the clipboard. Paste the link into the box instead.");
    }
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    const file = event.dataTransfer.files?.[0];
    if (file) {
      onFile(file);
      return;
    }
    // Dragging a link or an image from another tab gives a URL instead of a file.
    const url = event.dataTransfer.getData("text/uri-list") || event.dataTransfer.getData("text/plain");
    if (url) {
      setValue(url);
      onUrl(url);
    }
  }

  return (
    <div className="space-y-4">
      <form onSubmit={submit} className="flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <label htmlFor="source-url" className="sr-only">
            Link to a GIF or video
          </label>
          <input
            id="source-url"
            type="text"
            inputMode="url"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            value={value}
            onChange={(event) => setValue(event.target.value)}
            placeholder={
              telegramEnabled
                ? "Paste an X, Tenor, GIPHY or Telegram link"
                : "Paste an X, Tenor or GIPHY link"
            }
            disabled={busy}
            className="h-12 w-full rounded-xl border border-line bg-surface pl-4 pr-24 text-base text-fg placeholder:text-muted disabled:opacity-60"
          />
          <button
            type="button"
            onClick={pasteFromClipboard}
            disabled={busy}
            className="absolute right-1.5 top-1.5 inline-flex h-9 items-center gap-1.5 rounded-lg bg-surface-2 px-3 text-sm font-medium text-fg transition-colors hover:bg-accent-soft disabled:opacity-50"
          >
            <ClipboardPaste className="size-4" aria-hidden />
            Paste
          </button>
        </div>
        <Button
          type="submit"
          variant="primary"
          size="lg"
          disabled={busy}
          icon={
            busy ? (
              <Loader2 className="size-5 animate-spin" aria-hidden />
            ) : (
              <ArrowRight className="size-5" aria-hidden />
            )
          }
        >
          {busy ? "Loading" : "Load"}
        </Button>
      </form>

      {gifSearchEnabled && gifSearchOpen ? (
        <GifSearch busy={busy} onPick={onGif} onClose={() => setGifSearchOpen(false)} />
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        {gifSearchEnabled && !gifSearchOpen ? (
          <button
            type="button"
            onClick={() => setGifSearchOpen(true)}
            className="mr-1 inline-flex items-center gap-1.5 rounded-full border border-accent bg-accent-soft px-3 py-1.5 text-xs font-medium text-accent transition-colors hover:bg-accent hover:text-accent-fg"
          >
            <Search className="size-3.5" aria-hidden />
            Search for a GIF
          </button>
        ) : null}
        <span className="text-xs text-muted">Try one:</span>
        {samples.map((sample) => (
          <button
            key={sample.url}
            type="button"
            disabled={busy}
            onClick={() => {
              setValue(sample.url);
              onUrl(sample.url);
            }}
            className="rounded-full border border-line bg-surface px-3 py-1.5 text-xs font-medium text-fg transition-colors hover:border-accent hover:bg-accent-soft disabled:opacity-50"
          >
            {sample.label}
          </button>
        ))}
      </div>

      <div
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
        className={cx(
          "flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-4 py-5 text-center transition-colors",
          dragging ? "border-accent bg-accent-soft" : "border-line bg-surface-2/60",
        )}
      >
        <Upload className="size-5 text-muted" aria-hidden />
        <p className="text-sm text-muted">
          Drop a GIF, video, image or Telegram sticker file here, or{" "}
          <button
            type="button"
            disabled={busy}
            onClick={() => fileInput.current?.click()}
            className="font-medium text-accent underline underline-offset-2 hover:text-accent-strong disabled:opacity-50"
          >
            choose a file
          </button>
        </p>
        <input
          ref={fileInput}
          type="file"
          accept={ACCEPTED_FILES}
          className="sr-only"
          tabIndex={-1}
          aria-label="Choose a GIF, video or image file"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) onFile(file);
            event.target.value = "";
          }}
        />
      </div>
    </div>
  );
}
