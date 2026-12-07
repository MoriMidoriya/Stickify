import { unstable_rethrow } from "next/navigation";
import type { NextRequest } from "next/server";
import { ApiError, errorResponse } from "@/lib/server/errors";
import { assertRateLimit, assertSameOrigin } from "@/lib/server/guard";
import { API_UA, getHeader, limitedWebStream, safeRequest } from "@/lib/server/safeFetch";
import { LIBRARY_MAX_BYTES, LIBRARY_SOUND_PATTERN } from "@/lib/shared/sounds";
import { baseMime } from "@/lib/shared/limits";

/**
 * GET /api/sounds/file?u=<mp3 url on myinstants.com>
 *
 * Streams one sound the user chose from the library back to this site's own
 * pages, because Myinstants' MP3 files don't allow cross-origin reads. It is
 * not a general relay: only MP3s in Myinstants' sounds folder are accepted,
 * and previews are played straight from myinstants.com without touching it.
 */

export const maxDuration = 30;

const DEADLINE_MS = 25_000;
/** What the file may be declared as. Some servers label MP3 as generic bytes. */
const ACCEPTED_TYPES = new Set(["audio/mpeg", "audio/mp3", "application/octet-stream", "binary/octet-stream", ""]);

export async function GET(request: NextRequest) {
  try {
    assertSameOrigin(request);
    assertRateLimit(request, "sounds-file", 30);

    if (process.env.STICKIFY_DISABLE_SOUND_LIBRARY === "1") {
      throw new ApiError("NOT_CONFIGURED", "Sound search is turned off on this site.");
    }

    const target = request.nextUrl.searchParams.get("u") ?? "";
    // Checked on the parsed URL as well, so nothing odd survives normalisation.
    let normalised = "";
    try {
      normalised = new URL(target).toString();
    } catch {
      normalised = "";
    }
    if (!LIBRARY_SOUND_PATTERN.test(target) || !LIBRARY_SOUND_PATTERN.test(normalised)) {
      throw new ApiError("INVALID_URL", "Only sounds from Myinstants can be added this way.");
    }

    const signal = AbortSignal.any([AbortSignal.timeout(DEADLINE_MS), request.signal]);
    const upstream = await safeRequest(normalised, { signal, headers: { "user-agent": API_UA } });

    // A redirect away from the sounds folder would turn this into an open relay.
    if (!LIBRARY_SOUND_PATTERN.test(upstream.url.toString())) {
      upstream.dispose();
      throw new ApiError("UPSTREAM_ERROR", "Myinstants sent that sound somewhere unexpected.");
    }
    if (upstream.status === 404 || upstream.status === 410) {
      upstream.dispose();
      throw new ApiError("NOT_FOUND", "That sound is no longer on Myinstants.");
    }
    if (upstream.status !== 200) {
      upstream.dispose();
      throw new ApiError(
        "UPSTREAM_ERROR",
        "Myinstants didn't hand over that sound. Open its page and use Download MP3 instead.",
      );
    }
    if (!ACCEPTED_TYPES.has(baseMime(getHeader(upstream, "content-type")))) {
      upstream.dispose();
      throw new ApiError("UNSUPPORTED_MEDIA", "That link doesn't point to an MP3 file.");
    }
    const encoding = getHeader(upstream, "content-encoding").trim().toLowerCase();
    if (encoding && encoding !== "identity") {
      upstream.dispose();
      throw new ApiError("UPSTREAM_ERROR", "Myinstants sent that sound in an unexpected form.");
    }
    const declaredLength = Number(getHeader(upstream, "content-length"));
    if (Number.isFinite(declaredLength) && declaredLength > LIBRARY_MAX_BYTES) {
      upstream.dispose();
      throw new ApiError("TOO_LARGE", "That sound is larger than 3 MB.");
    }

    const headers = new Headers({
      "Content-Type": "audio/mpeg",
      "Cache-Control": "private, max-age=3600",
      // Third-party bytes served from our origin must never be interpreted as a page.
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Content-Disposition": "attachment",
      "Cross-Origin-Resource-Policy": "same-origin",
      "X-Robots-Tag": "noindex",
    });
    if (Number.isFinite(declaredLength) && declaredLength > 0) {
      headers.set("Content-Length", String(declaredLength));
    }
    return new Response(limitedWebStream(upstream, LIBRARY_MAX_BYTES), { status: 200, headers });
  } catch (error) {
    unstable_rethrow(error);
    return errorResponse(error);
  }
}
