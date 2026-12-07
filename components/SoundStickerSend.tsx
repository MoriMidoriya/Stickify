"use client";

import { CheckCircle2, Download, Loader2, MonitorSmartphone, Send, Volume2 } from "lucide-react";
import { useState, useSyncExternalStore, type ReactNode } from "react";
import { toast } from "sonner";
import { UserError } from "@/lib/client/api";
import {
  COMPANION_DOWNLOAD,
  companionVersion,
  handToCompanion,
  subscribeToCompanion,
} from "@/lib/client/companion";
import { SoundStickerError, buildSoundSticker } from "@/lib/sticker/soundSticker";
import type { StickerResult } from "@/lib/stickerConverter";
import { Button } from "./ui";

interface SoundStickerSendProps {
  sticker: StickerResult;
  sound: AudioBuffer;
  /** File name without extension; shown on the card in WhatsApp Web. */
  name: string;
}

function Step({ number, children }: { number: number; children: ReactNode }) {
  return (
    <li className="flex gap-2.5">
      <span className="mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-accent-soft text-[11px] font-semibold text-accent">
        {number}
      </span>
      <span>{children}</span>
    </li>
  );
}

const downloadLink =
  "inline-flex min-h-9 select-none items-center justify-center gap-2 rounded-lg bg-accent px-3 text-sm font-medium text-accent-fg shadow-sm transition-colors hover:bg-accent-strong";

/**
 * Sends the sticker with its sound attached, through WhatsApp Web and the
 * Stickify Companion extension. WhatsApp's own sticker maker only offers
 * sound to some accounts, and a website can't send WhatsApp messages, so the
 * extension does the one step that has to happen inside WhatsApp Web.
 */
export function SoundStickerSend({ sticker, sound, name }: SoundStickerSendProps) {
  const version = useSyncExternalStore(subscribeToCompanion, companionVersion, () => null);
  const [state, setState] = useState<"idle" | "working" | "handed">("idle");
  // Rendered only after a conversion in the browser, so navigator is available.
  const [onPhone] = useState(() => /Android|iPhone|iPad|iPod/i.test(navigator.userAgent));

  async function send() {
    if (state === "working") return;
    setState("working");
    try {
      await handToCompanion(await buildSoundSticker(sticker, sound), name);
      setState("handed");
    } catch (error) {
      setState("idle");
      toast.error(
        error instanceof UserError || error instanceof SoundStickerError
          ? error.message
          : "Couldn't get the sound sticker ready. Please try again.",
      );
    }
  }

  return (
    <div className="rounded-xl border border-accent/40 bg-accent-soft/40 p-3.5">
      <p className="flex items-center gap-2 text-sm font-semibold text-fg">
        <Volume2 className="size-4 text-accent" aria-hidden />
        Send it as a sound sticker
      </p>

      {version ? (
        <>
          <p className="mt-1 text-xs leading-5 text-muted">
            Opens WhatsApp Web with this sticker and its sound ready. Nothing is sent until you press
            Send there.
          </p>
          <div className="mt-3">
            <Button
              variant="primary"
              onClick={send}
              disabled={state === "working"}
              icon={
                state === "working" ? (
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                ) : (
                  <Send className="size-4" aria-hidden />
                )
              }
            >
              {state === "handed" ? "Open in WhatsApp Web again" : "Open in WhatsApp Web"}
            </Button>
          </div>
          {state === "handed" ? (
            <div className="mt-3 rounded-lg border border-line bg-surface p-3" aria-live="polite">
              <p className="flex items-center gap-2 text-xs font-medium text-fg">
                <CheckCircle2 className="size-4 text-accent" aria-hidden />
                WhatsApp Web has your sticker. Look for the Stickify card in its bottom right corner.
              </p>
              <ol className="mt-2 space-y-1.5 text-xs leading-5 text-fg">
                <Step number={1}>
                  Open a chat and press <strong>Send to this chat</strong>, or press{" "}
                  <strong>Send to myself</strong>.
                </Step>
                <Step number={2}>
                  On your phone, tap the sticker and choose <strong>Add to Favorites</strong>. From
                  then on you can send it from your phone like any other sticker.
                </Step>
              </ol>
            </div>
          ) : null}
        </>
      ) : onPhone ? (
        <p className="mt-1 flex gap-2 text-xs leading-5 text-muted">
          <MonitorSmartphone className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>
            This step needs a computer. Make the sticker in Chrome, Edge or Brave on a laptop or
            desktop and send it from there. Once it is in a chat, you can save it to Favorites on
            your phone and use it there.
          </span>
        </p>
      ) : (
        <>
          <p className="mt-1 text-xs leading-5 text-muted">
            WhatsApp attaches the sound when the sticker is sent, and a website can&apos;t send for
            you. The free Stickify Companion extension does that step from WhatsApp Web. Set it up
            once, in Chrome, Edge or Brave on a computer:
          </p>
          <ol className="mt-3 space-y-2 text-xs leading-5 text-fg">
            <Step number={1}>
              <a href={COMPANION_DOWNLOAD} download className={downloadLink}>
                <Download className="size-4" aria-hidden />
                Download the extension
              </a>
              <span className="mt-1 block">Then unzip the file.</span>
            </Step>
            <Step number={2}>
              Open <code className="rounded bg-surface-2 px-1 py-0.5">chrome://extensions</code> in a
              new tab and switch on <strong>Developer mode</strong>.
            </Step>
            <Step number={3}>
              Press <strong>Load unpacked</strong> and choose the unzipped folder.
            </Step>
            <Step number={4}>
              Reload this page. Your sticker is kept under Recent stickers, and the send button
              appears here.
            </Step>
          </ol>
        </>
      )}

      <p className="mt-3 text-xs leading-5 text-muted">
        This is unofficial. It relies on parts of WhatsApp Web that WhatsApp doesn&apos;t offer to other
        apps, so it can stop working when WhatsApp changes, and WhatsApp doesn&apos;t approve tools like
        it. Whether the sound plays also depends on the other person&apos;s WhatsApp.
      </p>
    </div>
  );
}
