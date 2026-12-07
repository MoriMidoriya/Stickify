import type { SoundSticker } from "@/lib/sticker/soundSticker";
import { UserError } from "./api";

/**
 * Talks to the Stickify Companion browser extension (the `extension/` folder).
 *
 * A website cannot send a WhatsApp message, and WhatsApp's own sticker maker
 * only attaches sound for accounts where WhatsApp has switched that on. The
 * extension runs inside WhatsApp Web, where the sticker and its sound can be
 * sent together. This page hands it the two files; nothing is sent until the
 * visitor presses Send there.
 *
 * The page and the extension's content script share a window but not their
 * JavaScript, so they talk through window.postMessage, tagged and limited to
 * this origin.
 */
export const COMPANION_TAG = "stickify-companion";

/** Where the built extension is served from (see scripts/build-extension.mjs). */
export const COMPANION_DOWNLOAD = "/stickify-companion.zip";

interface ReadyMessage {
  tag: typeof COMPANION_TAG;
  from: "extension";
  type: "ready";
  version: string;
}

interface ResultMessage {
  tag: typeof COMPANION_TAG;
  from: "extension";
  type: "result";
  id: string;
  ok: boolean;
  error?: string;
}

type ExtensionMessage = ReadyMessage | ResultMessage;

let version: string | null = null;
let listening = false;
const subscribers = new Set<() => void>();
const waiting = new Map<string, (message: ResultMessage) => void>();

function isExtensionMessage(data: unknown): data is ExtensionMessage {
  if (typeof data !== "object" || data === null) return false;
  const message = data as Partial<ExtensionMessage>;
  return message.tag === COMPANION_TAG && message.from === "extension";
}

function onMessage(event: MessageEvent) {
  if (event.source !== window || event.origin !== window.location.origin) return;
  if (!isExtensionMessage(event.data)) return;
  const message = event.data;
  if (message.type === "ready") {
    if (version !== message.version) {
      version = message.version;
      subscribers.forEach((notify) => notify());
    }
  } else if (message.type === "result") {
    waiting.get(message.id)?.(message);
  }
}

function post(message: Record<string, unknown>) {
  window.postMessage({ tag: COMPANION_TAG, from: "page", ...message }, window.location.origin);
}

/** For useSyncExternalStore: re-render when the extension announces itself. */
export function subscribeToCompanion(notify: () => void): () => void {
  subscribers.add(notify);
  if (!listening) {
    listening = true;
    window.addEventListener("message", onMessage);
  }
  // The extension's script may have loaded before this page was listening.
  post({ type: "ping" });
  return () => {
    subscribers.delete(notify);
  };
}

/** The installed extension's version, or null when it isn't installed (or not on this browser). */
export function companionVersion(): string | null {
  return version;
}

const FAILURES: Record<string, string> = {
  reload: "The extension was updated or reloaded. Reload this page and try again.",
  tooLarge: "The sticker is too large to hand over. Shorten the clip and create it again.",
};

/** Give a sound sticker to the extension, which opens WhatsApp Web with it ready to send. */
export function handToCompanion(sticker: SoundSticker, name: string): Promise<void> {
  if (!version) return Promise.reject(new UserError("The Stickify Companion extension isn't installed."));

  const id = crypto.randomUUID();
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      waiting.delete(id);
      reject(new UserError("The extension didn't answer. Reload this page and try again."));
    }, 20_000);

    waiting.set(id, (message) => {
      clearTimeout(timer);
      waiting.delete(id);
      if (message.ok) resolve();
      else {
        reject(
          new UserError(
            FAILURES[message.error ?? ""] ?? "The extension couldn't open WhatsApp Web. Please try again.",
          ),
        );
      }
    });

    post({
      type: "handoff",
      id,
      sticker: {
        webp: sticker.webp,
        audio: sticker.audio,
        mimetype: sticker.mimetype,
        seconds: sticker.seconds,
        side: sticker.side,
        name,
      },
    });
  });
}
