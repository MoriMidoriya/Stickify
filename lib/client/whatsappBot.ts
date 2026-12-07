import type { ApiFailure } from "@/lib/shared/types";
import { UserError } from "./api";

/**
 * Browser side of "send to my WhatsApp".
 *
 * The visitor messages the site's WhatsApp number; the reply contains a link
 * back to this site with a token (`?wa=...`). That token is kept in
 * localStorage for the 24 hours WhatsApp allows, and is sent along with each
 * sticker so the server knows whose chat to deliver to.
 */

/** The site's WhatsApp number in international format without "+", or "" when delivery is off. */
export const WHATSAPP_NUMBER = (process.env.NEXT_PUBLIC_WHATSAPP_NUMBER ?? "").replace(/\D/g, "");

const STORAGE_KEY = "stickify-whatsapp-session";
const CHANGE_EVENT = "stickify-whatsapp-session-change";

export interface WhatsAppSession {
  token: string;
  /** Unix seconds when WhatsApp stops accepting deliveries for this connection. */
  expiresAt: number;
}

/** Read the expiry out of a token. The server is what actually verifies it. */
function decode(token: string): WhatsAppSession | null {
  try {
    const payload = token.split(".")[0].replace(/-/g, "+").replace(/_/g, "/");
    const data = JSON.parse(atob(payload)) as { e?: unknown };
    return typeof data.e === "number" ? { token, expiresAt: data.e } : null;
  } catch {
    return null;
  }
}

function notify(): void {
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

/** The stored token, or null when there is none or it has expired. */
export function readToken(): string | null {
  try {
    const token = localStorage.getItem(STORAGE_KEY);
    const session = token ? decode(token) : null;
    if (!session || session.expiresAt * 1000 <= Date.now()) return null;
    return session.token;
  } catch {
    return null;
  }
}

export function sessionFromToken(token: string | null): WhatsAppSession | null {
  return token ? decode(token) : null;
}

/** Keep a token from a connect link. Returns false if it is malformed or already expired. */
export function storeToken(token: string): boolean {
  const session = decode(token);
  if (!session || session.expiresAt * 1000 <= Date.now()) return false;
  try {
    localStorage.setItem(STORAGE_KEY, token);
  } catch {
    return false;
  }
  notify();
  return true;
}

export function clearToken(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Nothing stored anyway.
  }
  notify();
}

/** Subscribe to connection changes, including ones made in another tab. */
export function subscribeToToken(onChange: () => void): () => void {
  window.addEventListener(CHANGE_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(CHANGE_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

/** Link that opens WhatsApp on a chat with the site's number, message pre-written. */
export function connectLink(): string {
  return `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent("Connect me to Stickify")}`;
}

/** Link that just opens the chat with the site's number. */
export function chatLink(): string {
  return `https://wa.me/${WHATSAPP_NUMBER}`;
}

/** Deliver one sticker to the connected chat. */
export async function deliverSticker(
  webp: Blob | ArrayBuffer,
  token: string,
  signal?: AbortSignal,
): Promise<void> {
  let response: Response;
  try {
    response = await fetch("/api/whatsapp/send", {
      method: "POST",
      headers: { "Content-Type": "image/webp", "X-Stickify-WhatsApp": token },
      body: webp,
      signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new UserError("Couldn't reach the server. Check your connection and try again.");
  }
  if (response.ok) return;

  let message = "WhatsApp didn't accept that sticker. Please try again.";
  let code: ApiFailure["error"]["code"] | undefined;
  try {
    const payload = (await response.json()) as ApiFailure;
    message = payload.error.message;
    code = payload.error.code;
  } catch {
    // Not JSON: keep the default message.
  }
  // A rejected token is useless from now on; forget it so the UI offers to reconnect.
  if (code === "FORBIDDEN") clearToken();
  throw new UserError(message, code);
}
