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
  | "BAD_REQUEST";

export interface ApiFailure {
  ok: false;
  error: { code: ErrorCode; message: string };
}

export type ResolveResponse = ResolveSuccess | ApiFailure;
