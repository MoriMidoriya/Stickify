import type { TelegramSetSuccess, TelegramSticker } from "@/lib/shared/types";
import { ApiError } from "./errors";
import { fetchJson, safeRequest, type SafeResponse } from "./safeFetch";

/**
 * Telegram Bot API client for reading sticker sets.
 *
 * Telegram only exposes sticker files through the Bot API, so this needs a bot
 * token (free from @BotFather) in TELEGRAM_BOT_TOKEN. The token is part of
 * every Bot API URL, including file downloads, which is why files are streamed
 * through /api/telegram/file instead of being linked to directly, and why no
 * error raised here ever includes a URL.
 */

const API_BASE = "https://api.telegram.org";

/** Sticker set short names: 1-64 letters, digits or underscores, starting with a letter. */
export const SET_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
/** Bot API file ids are URL-safe base64. */
export const FILE_ID_PATTERN = /^[A-Za-z0-9_-]{16,256}$/;

function botToken(): string {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  if (!token) {
    throw new ApiError(
      "NOT_CONFIGURED",
      "Telegram import isn't switched on for this site yet (it needs a Telegram bot token).",
    );
  }
  return token;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** Call a Bot API method and return its `result`, mapping failures to user-facing errors. */
async function callBotApi(
  method: string,
  params: Record<string, string>,
  signal: AbortSignal | undefined,
): Promise<unknown> {
  const url = `${API_BASE}/bot${botToken()}/${method}?${new URLSearchParams(params)}`;

  let status: number;
  let data: unknown;
  try {
    ({ status, data } = await fetchJson(url, { signal, headersTimeoutMs: 10_000 }));
  } catch (error) {
    if (error instanceof ApiError && error.code === "TIMEOUT") {
      throw new ApiError("TIMEOUT", "Telegram took too long to respond. Please try again.");
    }
    throw new ApiError("UPSTREAM_ERROR", "Couldn't reach Telegram. Please try again in a moment.");
  }

  if (isRecord(data) && data.ok === true) return data.result;

  const code = isRecord(data) && typeof data.error_code === "number" ? data.error_code : status;
  const description = isRecord(data) && typeof data.description === "string" ? data.description : "";

  if (code === 401 || (code === 404 && !/STICKERSET|file/i.test(description))) {
    // A rejected or malformed token. Tell the operator, not the visitor.
    console.error("[stickify] Telegram rejected TELEGRAM_BOT_TOKEN");
    throw new ApiError("NOT_CONFIGURED", "Telegram import isn't working on this site right now.");
  }
  if (code === 429) {
    throw new ApiError("RATE_LIMITED", "Telegram is rate-limiting this site. Try again in a minute.");
  }
  if (/STICKERSET_INVALID/i.test(description)) {
    throw new ApiError("NOT_FOUND", "That Telegram sticker set doesn't exist. Check the link.");
  }
  if (/file/i.test(description)) {
    throw new ApiError("NOT_FOUND", "Telegram no longer has that sticker file.");
  }
  throw new ApiError("UPSTREAM_ERROR", "Telegram returned an error. Please try again.");
}

export async function getStickerSet(name: string, signal?: AbortSignal): Promise<TelegramSetSuccess> {
  const result = await callBotApi("getStickerSet", { name }, signal);
  if (!isRecord(result) || !Array.isArray(result.stickers)) {
    throw new ApiError("UPSTREAM_ERROR", "Telegram returned an unexpected response.");
  }

  const stickers: TelegramSticker[] = [];
  for (const raw of result.stickers) {
    if (!isRecord(raw) || typeof raw.file_id !== "string") continue;
    const thumbnail = isRecord(raw.thumbnail) ? raw.thumbnail.file_id : undefined;
    stickers.push({
      id: raw.file_id,
      // A set may mix formats, so each sticker says what it is.
      format: raw.is_video === true ? "video" : raw.is_animated === true ? "animated" : "static",
      emoji: typeof raw.emoji === "string" ? raw.emoji : undefined,
      width: typeof raw.width === "number" ? raw.width : 512,
      height: typeof raw.height === "number" ? raw.height : 512,
      thumbnail: typeof thumbnail === "string" ? thumbnail : undefined,
    });
  }
  if (stickers.length === 0) {
    throw new ApiError("NO_MEDIA", "That Telegram set has no stickers in it.");
  }

  return {
    ok: true,
    name: typeof result.name === "string" ? result.name : name,
    title: typeof result.title === "string" ? result.title : name,
    stickers,
  };
}

const CONTENT_TYPES: Record<string, string> = {
  tgs: "application/x-tgsticker",
  webm: "video/webm",
  webp: "image/webp",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
};

export interface TelegramFile {
  response: SafeResponse;
  contentType: string;
}

/** Open a sticker (or thumbnail) file for streaming. The caller must consume or dispose it. */
export async function openTelegramFile(fileId: string, signal?: AbortSignal): Promise<TelegramFile> {
  const result = await callBotApi("getFile", { file_id: fileId }, signal);
  const path = isRecord(result) && typeof result.file_path === "string" ? result.file_path : "";
  // The path goes into a URL next to the token; accept only plain relative paths.
  if (!/^[A-Za-z0-9_\-./]+$/.test(path) || path.includes("..")) {
    throw new ApiError("NOT_FOUND", "Telegram no longer has that sticker file.");
  }

  let response: SafeResponse;
  try {
    response = await safeRequest(`${API_BASE}/file/bot${botToken()}/${path}`, { signal });
  } catch {
    throw new ApiError("UPSTREAM_ERROR", "Couldn't download the sticker from Telegram.");
  }
  if (response.status !== 200) {
    response.dispose();
    throw new ApiError("NOT_FOUND", "Telegram no longer has that sticker file.");
  }

  const extension = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
  return { response, contentType: CONTENT_TYPES[extension] ?? "application/octet-stream" };
}
