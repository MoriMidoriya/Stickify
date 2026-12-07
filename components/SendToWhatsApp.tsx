"use client";

import { CheckCircle2, ExternalLink, MessageCircle, Send, X } from "lucide-react";
import { useRef, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { UserError } from "@/lib/client/api";
import {
  WHATSAPP_NUMBER,
  chatLink,
  clearToken,
  connectLink,
  deliverSticker,
  readToken,
  sessionFromToken,
  subscribeToToken,
} from "@/lib/client/whatsappBot";
import { Button, ProgressBar } from "./ui";

export interface DeliverableSticker {
  id: string;
  webp: Blob | ArrayBuffer;
}

interface SendToWhatsAppProps {
  stickers: DeliverableSticker[];
  /** How the button names what is sent, e.g. "this sticker" or "all 12 stickers". */
  noun: string;
}

const linkButton =
  "inline-flex min-h-11 select-none items-center justify-center gap-2 rounded-xl bg-accent px-4 text-sm font-medium text-accent-fg shadow-sm transition-colors hover:bg-accent-strong";

/**
 * Delivers stickers into the visitor's own WhatsApp chat with the site's
 * number, where they arrive as real stickers that can be saved to Favorites.
 * Renders nothing when the site has no WhatsApp number configured.
 */
export function SendToWhatsApp({ stickers, noun }: SendToWhatsAppProps) {
  const token = useSyncExternalStore(subscribeToToken, readToken, () => null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [sentCount, setSentCount] = useState(0);
  const abort = useRef<AbortController | null>(null);

  if (!WHATSAPP_NUMBER) return null;

  const session = sessionFromToken(token);
  const sending = progress !== null;

  async function send() {
    if (!token || sending || stickers.length === 0) return;
    const controller = new AbortController();
    abort.current = controller;
    setSentCount(0);
    setProgress({ done: 0, total: stickers.length });

    let delivered = 0;
    try {
      for (const sticker of stickers) {
        if (controller.signal.aborted) break;
        await deliverSticker(sticker.webp, token, controller.signal);
        delivered += 1;
        setProgress({ done: delivered, total: stickers.length });
      }
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError")) {
        toast.error(error instanceof UserError ? error.message : "Sending to WhatsApp failed. Please try again.");
      }
    } finally {
      if (abort.current === controller) abort.current = null;
      setProgress(null);
      setSentCount(delivered);
    }
  }

  return (
    <div className="rounded-xl border border-line bg-surface-2/50 p-3.5">
      <p className="flex items-center gap-2 text-sm font-medium text-fg">
        <MessageCircle className="size-4 text-accent" aria-hidden />
        Send straight to your WhatsApp
      </p>

      {!session ? (
        <>
          <p className="mt-1 text-xs leading-5 text-muted">
            Works on any phone or computer, with no extra app. WhatsApp opens with a message to
            Stickify already written: send it, then tap the link in the reply to come back here.
          </p>
          <a href={connectLink()} target="_blank" rel="noopener noreferrer" className={`${linkButton} mt-3`}>
            <MessageCircle className="size-4" aria-hidden />
            Connect WhatsApp
          </a>
        </>
      ) : (
        <>
          <p className="mt-1 text-xs leading-5 text-muted">
            Connected until{" "}
            {new Date(session.expiresAt * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.
            Stickers arrive in your chat with Stickify; tap one there and choose Add to Favorites.
          </p>

          {sending ? (
            <div className="mt-3" aria-live="polite">
              <div className="mb-2 flex items-center justify-between gap-3">
                <span className="text-xs font-medium text-fg">
                  Sending {Math.min(progress.done + 1, progress.total)} of {progress.total}…
                </span>
                <Button size="sm" variant="ghost" onClick={() => abort.current?.abort()} icon={<X className="size-4" aria-hidden />}>
                  Stop
                </Button>
              </div>
              <ProgressBar fraction={progress.done / progress.total} label="Sending stickers to WhatsApp" />
            </div>
          ) : (
            <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
              <Button
                variant="primary"
                onClick={send}
                disabled={stickers.length === 0}
                icon={<Send className="size-4" aria-hidden />}
              >
                Send {noun} to my WhatsApp
              </Button>
              <Button size="sm" variant="ghost" onClick={clearToken}>
                Disconnect
              </Button>
            </div>
          )}

          {sentCount > 0 && !sending ? (
            <p className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-fg">
              <CheckCircle2 className="size-4 text-accent" aria-hidden />
              Sent {sentCount} sticker{sentCount === 1 ? "" : "s"}.
              <a
                href={chatLink()}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-medium text-accent underline underline-offset-2"
              >
                Open the chat <ExternalLink className="size-3" aria-hidden />
              </a>
            </p>
          ) : null}
        </>
      )}
    </div>
  );
}
