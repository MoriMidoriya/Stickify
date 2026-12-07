import { unstable_rethrow } from "next/navigation";
import type { NextRequest } from "next/server";
import { ApiError, errorResponse } from "@/lib/server/errors";
import { assertRateLimit, assertSameOrigin } from "@/lib/server/guard";
import { getLibrarySound, searchLibrary } from "@/lib/server/myinstants";
import { LIBRARY_SLUG_PATTERN, type SoundSearchSuccess } from "@/lib/shared/sounds";

/**
 * GET /api/sounds/search?q=<words>&page=<n>   search the sound library
 * GET /api/sounds/search?slug=<slug>          look up one sound (for pasted links)
 *
 * A pass-through to Myinstants' official API, which doesn't allow
 * cross-origin reads. Results are not stored.
 */

export const maxDuration = 30;

const MAX_QUERY_LENGTH = 80;
/** Their API stops at 250 results, 10 per page. */
const MAX_PAGE = 25;

export async function GET(request: NextRequest) {
  try {
    assertSameOrigin(request);
    assertRateLimit(request, "sounds-search", 40);

    // Optional kill switch (see README): the manual route keeps working without it.
    if (process.env.STICKIFY_DISABLE_SOUND_LIBRARY === "1") {
      throw new ApiError("NOT_CONFIGURED", "Sound search is turned off on this site.");
    }

    const params = request.nextUrl.searchParams;
    const signal = AbortSignal.any([AbortSignal.timeout(15_000), request.signal]);
    const headers = { "Cache-Control": "private, max-age=300" };

    const slug = params.get("slug");
    if (slug !== null) {
      if (!LIBRARY_SLUG_PATTERN.test(slug)) {
        throw new ApiError("INVALID_URL", "That doesn't look like a link to a Myinstants sound.");
      }
      const body: SoundSearchSuccess = {
        ok: true,
        items: [await getLibrarySound(slug, signal)],
        hasMore: false,
      };
      return Response.json(body, { headers });
    }

    const query = (params.get("q") ?? "").trim().replace(/\s+/g, " ");
    if (!query) throw new ApiError("BAD_REQUEST", "Type something to search for.");
    if (query.length > MAX_QUERY_LENGTH) throw new ApiError("BAD_REQUEST", "That search is too long.");

    const page = Number(params.get("page") ?? "1");
    if (!Number.isInteger(page) || page < 1 || page > MAX_PAGE) {
      throw new ApiError("BAD_REQUEST", 'Invalid "page" parameter.');
    }

    const body: SoundSearchSuccess = { ok: true, ...(await searchLibrary(query, page, signal)) };
    return Response.json(body, { headers });
  } catch (error) {
    // Let Next.js handle its own control-flow errors (e.g. the build-time prerender probe).
    unstable_rethrow(error);
    return errorResponse(error);
  }
}
