import { unstable_rethrow } from "next/navigation";
import type { NextRequest } from "next/server";
import { ApiError, errorResponse } from "@/lib/server/errors";
import { assertRateLimit, assertSameOrigin } from "@/lib/server/guard";
import { getHeader, limitedWebStream, safeRequest } from "@/lib/server/safeFetch";
import {
  MAX_REMOTE_BYTES,
  OPAQUE_TYPES,
  PROXY_MEDIA_TYPES,
  baseMime,
} from "@/lib/shared/limits";

/**
 * GET /api/proxy?url=<encoded media url>
 *
 * Streams a remote GIF / video / image back to this site's own pages, for
 * media hosts that don't allow cross-origin reads. The browser always tries the
 * host directly first and only falls back to this route.
 */

export const maxDuration = 30;

/** Leave headroom under maxDuration so we fail cleanly instead of being killed. */
const DEADLINE_MS = 27_000;

export async function GET(request: NextRequest) {
  try {
    assertSameOrigin(request);
    assertRateLimit(request, "proxy", 40);

    // Optional kill switch (see README): the app still works for every media
    // host that allows direct cross-origin downloads.
    if (process.env.STICKIFY_DISABLE_PROXY === "1") {
      throw new ApiError(
        "FORBIDDEN",
        "That site doesn't allow direct downloads, and server relaying is turned off here. Download the file and drop it in instead.",
      );
    }

    const target = request.nextUrl.searchParams.get("url");
    if (!target) throw new ApiError("BAD_REQUEST", 'Missing "url" parameter.');

    const signal = AbortSignal.any([AbortSignal.timeout(DEADLINE_MS), request.signal]);
    // A plain "*/*" Accept keeps CDNs from swapping in another format (some
    // serve WebP for a .gif URL when a browser-style Accept header is sent).
    const upstream = await safeRequest(target, { signal });

    if (upstream.status === 404 || upstream.status === 410) {
      upstream.dispose();
      throw new ApiError("NOT_FOUND", "That file no longer exists.");
    }
    if (upstream.status !== 200) {
      upstream.dispose();
      throw new ApiError(
        "UPSTREAM_ERROR",
        `The media host refused the request (HTTP ${upstream.status}).`,
      );
    }

    const upstreamType = baseMime(getHeader(upstream, "content-type"));
    let contentType: string;
    if (PROXY_MEDIA_TYPES.has(upstreamType)) {
      contentType = upstreamType;
    } else if (!upstreamType || OPAQUE_TYPES.has(upstreamType)) {
      // Untyped bytes are relayed as untyped bytes; the browser sniffs them.
      contentType = "application/octet-stream";
    } else {
      upstream.dispose();
      throw new ApiError(
        "UNSUPPORTED_MEDIA",
        "That link doesn't point to a GIF, video or image file.",
      );
    }

    const declaredLength = Number(getHeader(upstream, "content-length"));
    if (Number.isFinite(declaredLength) && declaredLength > MAX_REMOTE_BYTES) {
      upstream.dispose();
      throw new ApiError("TOO_LARGE", "That file is larger than 25 MB.");
    }

    const headers = new Headers({
      "Content-Type": contentType,
      "Cache-Control": "private, max-age=3600",
      // Third-party bytes served from our origin must never be interpreted as a page.
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Content-Disposition": "attachment",
      "Cross-Origin-Resource-Policy": "same-origin",
      "X-Robots-Tag": "noindex",
    });

    const contentEncoding = getHeader(upstream, "content-encoding").trim().toLowerCase();
    if (contentEncoding && contentEncoding !== "identity") {
      headers.set("Content-Encoding", contentEncoding);
    } else if (Number.isFinite(declaredLength) && declaredLength > 0) {
      headers.set("Content-Length", String(declaredLength));
      // Streaming platforms may drop Content-Length; this copy drives the progress bar.
      headers.set("X-Media-Length", String(declaredLength));
    }

    return new Response(limitedWebStream(upstream, MAX_REMOTE_BYTES), { status: 200, headers });
  } catch (error) {
    // Let Next.js handle its own control-flow errors (e.g. the build-time prerender probe).
    unstable_rethrow(error);
    return errorResponse(error);
  }
}
