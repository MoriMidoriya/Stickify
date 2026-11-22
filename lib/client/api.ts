import { MAX_REMOTE_BYTES, OPAQUE_TYPES, PROXY_MEDIA_TYPES, baseMime } from "@/lib/shared/limits";
import type { ErrorCode, ResolveResponse, ResolveSuccess } from "@/lib/shared/types";

/** An error whose message is written for the user and can be shown in a toast. */
export class UserError extends Error {
  constructor(
    message: string,
    readonly code?: ErrorCode,
  ) {
    super(message);
    this.name = "UserError";
  }
}

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

/** Ask the server to turn a page link (X, Tenor, GIPHY, ...) into direct media URLs. */
export async function resolveLink(url: string, signal?: AbortSignal): Promise<ResolveSuccess> {
  let response: Response;
  try {
    response = await fetch("/api/resolve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url }),
      signal,
    });
  } catch (error) {
    if (isAbort(error)) throw error;
    throw new UserError("Couldn't reach the server. Check your connection and try again.");
  }

  let payload: ResolveResponse | null = null;
  try {
    payload = (await response.json()) as ResolveResponse;
  } catch {
    payload = null;
  }

  if (!payload) {
    throw new UserError(
      response.status === 504
        ? "The link took too long to resolve. Please try again."
        : "The server returned an unexpected response. Please try again.",
    );
  }
  if (!payload.ok) throw new UserError(payload.error.message, payload.error.code);
  if (payload.items.length === 0) {
    throw new UserError("Couldn't find a GIF or video at that link.", "NO_MEDIA");
  }
  return payload;
}

export interface DownloadProgress {
  received: number;
  /** Null when the server didn't say how big the file is. */
  total: number | null;
}

async function readWithLimit(
  response: Response,
  onProgress: ((progress: DownloadProgress) => void) | undefined,
): Promise<Blob> {
  const type = baseMime(response.headers.get("content-type"));
  const declared = Number(
    response.headers.get("content-length") ?? response.headers.get("x-media-length"),
  );
  const total = Number.isFinite(declared) && declared > 0 ? declared : null;

  if (total !== null && total > MAX_REMOTE_BYTES) {
    await response.body?.cancel().catch(() => {});
    throw new UserError("That file is larger than 25 MB. Try a shorter clip.", "TOO_LARGE");
  }

  if (!response.body) {
    const blob = await response.blob();
    if (blob.size > MAX_REMOTE_BYTES) {
      throw new UserError("That file is larger than 25 MB. Try a shorter clip.", "TOO_LARGE");
    }
    return blob;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    received += value.byteLength;
    if (received > MAX_REMOTE_BYTES) {
      await reader.cancel().catch(() => {});
      throw new UserError("That file is larger than 25 MB. Try a shorter clip.", "TOO_LARGE");
    }
    chunks.push(value as Uint8Array<ArrayBuffer>);
    onProgress?.({ received, total });
  }
  return new Blob(chunks, { type });
}

function isRelayableType(contentType: string | null): boolean {
  const type = baseMime(contentType);
  return !type || PROXY_MEDIA_TYPES.has(type) || OPAQUE_TYPES.has(type);
}

/**
 * Download a media file into memory.
 *
 * The file is fetched straight from its host when that host allows
 * cross-origin reads (most media CDNs do), which is faster and costs the
 * server nothing. Only if that fails does it go through /api/proxy.
 */
export async function downloadMedia(
  url: string,
  options: { signal?: AbortSignal; onProgress?: (progress: DownloadProgress) => void } = {},
): Promise<Blob> {
  const { signal, onProgress } = options;

  if (url.startsWith("https://")) {
    try {
      const direct = await fetch(url, {
        mode: "cors",
        credentials: "omit",
        referrerPolicy: "no-referrer",
        signal,
      });
      if (direct.ok && isRelayableType(direct.headers.get("content-type"))) {
        return await readWithLimit(direct, onProgress);
      }
      await direct.body?.cancel().catch(() => {});
    } catch (error) {
      if (isAbort(error)) throw error;
      if (error instanceof UserError && error.code === "TOO_LARGE") throw error;
      // CORS refusal, hot-link protection or a network block: use the proxy.
    }
  }

  let proxied: Response;
  try {
    proxied = await fetch(`/api/proxy?url=${encodeURIComponent(url)}`, { signal });
  } catch (error) {
    if (isAbort(error)) throw error;
    throw new UserError("Couldn't download the media. Check your connection and try again.");
  }

  if (!proxied.ok) {
    let message = "Couldn't download the media from that site.";
    let code: ErrorCode | undefined;
    try {
      const payload = (await proxied.json()) as ResolveResponse;
      if (!payload.ok) {
        message = payload.error.message;
        code = payload.error.code;
      }
    } catch {
      // Non-JSON error page (for example a platform timeout); keep the default.
    }
    throw new UserError(message, code);
  }

  try {
    return await readWithLimit(proxied, onProgress);
  } catch (error) {
    if (isAbort(error) || error instanceof UserError) throw error;
    throw new UserError("The download was interrupted. Please try again.");
  }
}
