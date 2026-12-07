/**
 * Types shared between the API routes and the browser code.
 */

/** How the browser should decode a resolved file. */
export type MediaKind = "video" | "gif" | "image";

export type MediaSourceSite = "x" | "tenor" | "giphy" | "direct" | "page";

export interface ResolvedItem {
  /** Direct, downloadable media URL. */
  url: string;
  kind: MediaKind;
  /** MIME type if the upstream told us. */
  mime?: string;
  width?: number;
  height?: number;
  /** Seconds. */
  duration?: number;
  /** Poster / preview image, used by the media picker. */
  thumbnail?: string;
  /** Bytes, when known up front. */
  size?: number;
}

export interface ResolveSuccess {
  ok: true;
  source: MediaSourceSite;
  title?: string;
  items: ResolvedItem[];
  /** Non-fatal note for the user, e.g. "this post only has a photo". */
  notice?: string;
}

export type ErrorCode =
  | "INVALID_URL"
  | "BLOCKED_URL"
  | "NOT_FOUND"
  | "POST_UNAVAILABLE"
  | "NO_MEDIA"
  | "UNSUPPORTED_MEDIA"
  | "TOO_LARGE"
  | "UPSTREAM_ERROR"
  | "TIMEOUT"
  | "RATE_LIMITED"
  | "FORBIDDEN"
  | "BAD_REQUEST"
  | "NOT_CONFIGURED";

export interface ApiFailure {
  ok: false;
  error: { code: ErrorCode; message: string };
}

export type ResolveResponse = ResolveSuccess | ApiFailure;

/* ------------------------------------------------------------ Telegram */

/** How a Telegram sticker is stored: .webp/.png, .tgs (Lottie) or .webm (VP9 with alpha). */
export type TelegramStickerFormat = "static" | "animated" | "video";

export interface TelegramSticker {
  /** Bot API file id; pass it to /api/telegram/file to download the sticker. */
  id: string;
  format: TelegramStickerFormat;
  emoji?: string;
  width: number;
  height: number;
  /** File id of a small still preview, when Telegram provides one. */
  thumbnail?: string;
}

export interface TelegramSetSuccess {
  ok: true;
  /** Short name from the link, e.g. "Animals". */
  name: string;
  title: string;
  stickers: TelegramSticker[];
}

export type TelegramSetResponse = TelegramSetSuccess | ApiFailure;
