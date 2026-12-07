import type { TelegramSetResponse, TelegramSetSuccess } from "@/lib/shared/types";
import { UserError } from "./api";

/**
 * Pull the set name out of a Telegram sticker link, or return null if the text
 * isn't one. Handles t.me/addstickers/NAME, telegram.me/..., t.me/addemoji/NAME
 * and tg://addstickers?set=NAME.
 */
export function parseTelegramSetLink(text: string): string | null {
  const input = text.trim();
  const web = /(?:^|\/\/)(?:www\.)?(?:t|telegram)\.me\/(?:addstickers|addemoji)\/([A-Za-z][A-Za-z0-9_]{0,63})/i.exec(
    input,
  );
  if (web) return web[1];
  const app = /^tg:\/\/(?:addstickers|addemoji)\?(?:.*&)?set=([A-Za-z][A-Za-z0-9_]{0,63})/i.exec(input);
  return app ? app[1] : null;
}

/** URL of the same-origin relay for a Telegram file. */
export function telegramFileUrl(fileId: string): string {
  return `/api/telegram/file?id=${encodeURIComponent(fileId)}`;
}

export async function fetchTelegramSet(name: string, signal?: AbortSignal): Promise<TelegramSetSuccess> {
  let response: Response;
  try {
    response = await fetch(`/api/telegram/set?name=${encodeURIComponent(name)}`, { signal });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new UserError("Couldn't reach the server. Check your connection and try again.");
  }

  let payload: TelegramSetResponse | null = null;
  try {
    payload = (await response.json()) as TelegramSetResponse;
  } catch {
    payload = null;
  }
  if (!payload) throw new UserError("The server returned an unexpected response. Please try again.");
  if (!payload.ok) throw new UserError(payload.error.message, payload.error.code);
  return payload;
}

/** Download one sticker file from the relay. */
export async function fetchTelegramFile(fileId: string, signal?: AbortSignal): Promise<Blob> {
  let response: Response;
  try {
    response = await fetch(telegramFileUrl(fileId), { signal });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new UserError("Couldn't download that sticker. Check your connection and try again.");
  }
  if (!response.ok) {
    let message = "Couldn't download that sticker from Telegram.";
    try {
      const payload = (await response.json()) as TelegramSetResponse;
      if (!payload.ok) message = payload.error.message;
    } catch {
      // Not JSON: keep the default message.
    }
    throw new UserError(message);
  }
  return response.blob();
}
