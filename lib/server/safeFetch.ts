import http from "node:http";
import https from "node:https";
import { Readable, pipeline } from "node:stream";
import zlib from "node:zlib";
import { ApiError } from "./errors";
import { assertPublicHttpUrl, pinnedLookup } from "./ssrf";

/**
 * A small HTTP client for talking to arbitrary, user-supplied hosts.
 *
 * It exists instead of `fetch` because it needs two things fetch can't give:
 * a pinned DNS lookup (see ssrf.ts) and a vetting step on every redirect hop.
 */

/** Sent to media hosts and web pages, which often reject unknown clients. */
export const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

/** Sent to JSON APIs that ask integrations to identify themselves. */
export const API_UA = "Stickify/1.0 (GIF-to-sticker converter)";

const DEFAULT_HEADERS_TIMEOUT_MS = 10_000;
const SOCKET_IDLE_TIMEOUT_MS = 15_000;
const MAX_REDIRECTS = 5;

export interface SafeRequestOptions {
  method?: "GET" | "HEAD";
  headers?: Record<string, string>;
  /** Time allowed until response headers arrive, across all redirect hops. */
  headersTimeoutMs?: number;
  /** Aborts the whole exchange, including a body that is still streaming. */
  signal?: AbortSignal;
}

export interface SafeResponse {
  status: number;
  headers: http.IncomingHttpHeaders;
  /** Final URL after redirects. */
  url: URL;
  body: http.IncomingMessage;
  /** Throw the body away and release the socket. */
  dispose(): void;
}

function headerValue(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

export function getHeader(response: SafeResponse, name: string): string {
  return headerValue(response.headers[name.toLowerCase()]);
}

function toApiError(error: unknown, timedOut: boolean): ApiError {
  if (error instanceof ApiError) return error;
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  if (code === "EBLOCKED") return new ApiError("BLOCKED_URL", "That address is not allowed.");
  if (timedOut || code === "ETIMEDOUT" || code === "ESOCKETTIMEDOUT") {
    return new ApiError("TIMEOUT", "The site took too long to respond. Please try again.");
  }
  if (code === "ENOTFOUND" || code === "EAI_AGAIN" || code === "EAI_NODATA") {
    return new ApiError("NOT_FOUND", "Couldn't find that site. Check the link and try again.");
  }
  return new ApiError("UPSTREAM_ERROR", "Couldn't reach that site. Please try again.");
}

function requestOnce(
  url: URL,
  method: string,
  headers: Record<string, string>,
  signal: AbortSignal,
): Promise<http.IncomingMessage> {
  return new Promise((resolve, reject) => {
    const transport = url.protocol === "https:" ? https : http;
    const request = transport.request(
      url,
      {
        method,
        headers,
        signal,
        agent: false,
        // The vetted address is the one the socket connects to.
        lookup: pinnedLookup as never,
      },
      resolve,
    );
    request.setTimeout(SOCKET_IDLE_TIMEOUT_MS, () => {
      const idle: NodeJS.ErrnoException = new Error("Socket idle timeout");
      idle.code = "ETIMEDOUT";
      request.destroy(idle);
    });
    request.once("error", reject);
    request.end();
  });
}

/**
 * Request a public URL, following redirects manually so that every hop is
 * vetted. Resolves once headers arrive; the body is left for the caller.
 */
export async function safeRequest(
  target: string | URL,
  options: SafeRequestOptions = {},
): Promise<SafeResponse> {
  const { method = "GET", headersTimeoutMs = DEFAULT_HEADERS_TIMEOUT_MS, signal } = options;
  const headers: Record<string, string> = {
    "user-agent": BROWSER_UA,
    accept: "*/*",
    "accept-language": "en-US,en;q=0.8",
    "accept-encoding": "identity",
    ...options.headers,
  };

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, headersTimeoutMs);
  const onOuterAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener("abort", onOuterAbort, { once: true });
  }

  try {
    let url = assertPublicHttpUrl(String(target));
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const body = await requestOnce(url, method, headers, controller.signal);
      const status = body.statusCode ?? 0;
      const location = headerValue(body.headers.location);

      if (status >= 300 && status < 400 && location) {
        body.destroy();
        let next: string;
        try {
          next = new URL(location, url).toString();
        } catch {
          throw new ApiError("UPSTREAM_ERROR", "The site sent an invalid redirect.");
        }
        url = assertPublicHttpUrl(next);
        continue;
      }

      const dispose = () => {
        signal?.removeEventListener("abort", onOuterAbort);
        body.destroy();
      };
      // After headers, only the caller's signal may cut the body short.
      body.once("close", () => signal?.removeEventListener("abort", onOuterAbort));
      return { status, headers: body.headers, url, body, dispose };
    }
    throw new ApiError("UPSTREAM_ERROR", "That link redirects too many times.");
  } catch (error) {
    signal?.removeEventListener("abort", onOuterAbort);
    throw toApiError(error, timedOut);
  } finally {
    clearTimeout(timer);
  }
}

/** The response body with any Content-Encoding undone. */
function decodedBody(response: SafeResponse): Readable {
  const encoding = getHeader(response, "content-encoding").trim().toLowerCase();
  const noop = () => {};
  if (encoding === "gzip" || encoding === "x-gzip") {
    return pipeline(response.body, zlib.createGunzip(), noop);
  }
  if (encoding === "deflate") return pipeline(response.body, zlib.createInflate(), noop);
  if (encoding === "br") return pipeline(response.body, zlib.createBrotliDecompress(), noop);
  return response.body;
}

/**
 * Read a text body (HTML or JSON), stopping quietly at `maxBytes`. Pages are
 * only ever needed for their <head>, so truncation is fine.
 */
export async function readText(response: SafeResponse, maxBytes: number): Promise<string> {
  const stream = decodedBody(response);
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    for await (const chunk of stream) {
      const buffer = chunk as Buffer;
      chunks.push(buffer);
      total += buffer.length;
      if (total >= maxBytes) break;
    }
  } catch (error) {
    // A truncated compressed stream is acceptable if we already have data.
    if (total === 0) throw toApiError(error, false);
  } finally {
    stream.destroy();
    response.dispose();
  }
  return Buffer.concat(chunks).subarray(0, maxBytes).toString("utf8");
}

/** GET a URL and parse the body as JSON. Returns the HTTP status alongside. */
export async function fetchJson(
  target: string,
  options: SafeRequestOptions & { maxBytes?: number } = {},
): Promise<{ status: number; data: unknown }> {
  const response = await safeRequest(target, {
    ...options,
    headers: {
      accept: "application/json",
      "accept-encoding": "gzip, deflate, br",
      ...options.headers,
    },
  });
  const text = await readText(response, options.maxBytes ?? 2 * 1024 * 1024);
  let data: unknown = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = null;
  }
  return { status: response.status, data };
}

/** GET a web page's HTML (first `maxBytes` only). */
export async function fetchHtml(
  target: string,
  options: SafeRequestOptions & { maxBytes?: number } = {},
): Promise<{ status: number; html: string; url: URL; contentType: string }> {
  const response = await safeRequest(target, {
    ...options,
    headers: {
      accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5",
      "accept-encoding": "gzip, deflate, br",
      ...options.headers,
    },
  });
  const contentType = getHeader(response, "content-type");
  const html = await readText(response, options.maxBytes ?? 1024 * 1024);
  return { status: response.status, html, url: response.url, contentType };
}

/**
 * Expose a Node response body as a web stream that errors as soon as more than
 * `maxBytes` have passed through, so an oversized or lying upstream can't make
 * us relay unbounded data.
 */
export function limitedWebStream(response: SafeResponse, maxBytes: number): ReadableStream<Uint8Array> {
  let total = 0;
  const source = Readable.toWeb(response.body) as unknown as ReadableStream<Uint8Array>;
  return source.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        total += chunk.byteLength;
        if (total > maxBytes) {
          controller.error(new Error("Upstream body exceeded the size limit"));
          response.dispose();
          return;
        }
        controller.enqueue(chunk);
      },
    }),
  );
}
