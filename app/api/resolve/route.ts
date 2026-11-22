import { unstable_rethrow } from "next/navigation";
import type { NextRequest } from "next/server";
import { ApiError, errorResponse } from "@/lib/server/errors";
import { assertRateLimit, assertSameOrigin } from "@/lib/server/guard";
import { resolveMedia } from "@/lib/server/resolve";

/**
 * POST /api/resolve   { "url": "https://x.com/user/status/123" }
 *
 * Resolves a page link (X, Tenor, GIPHY, or any page / direct file) to the
 * direct media URLs behind it. Does no media processing; conversion happens
 * in the browser.
 */

export const maxDuration = 30;

const DEADLINE_MS = 25_000;
const MAX_BODY_BYTES = 8 * 1024;

export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    assertRateLimit(request, "resolve", 30);

    const raw = await request.text();
    if (raw.length > MAX_BODY_BYTES) {
      throw new ApiError("BAD_REQUEST", "Request body is too large.");
    }

    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      throw new ApiError("BAD_REQUEST", 'Send a JSON body like { "url": "https://..." }.');
    }
    const url = typeof body === "object" && body !== null ? (body as { url?: unknown }).url : undefined;

    const deadline = AbortSignal.timeout(DEADLINE_MS);
    let result;
    try {
      result = await resolveMedia(url, AbortSignal.any([deadline, request.signal]));
    } catch (error) {
      if (deadline.aborted && !(error instanceof ApiError && error.code !== "UPSTREAM_ERROR")) {
        throw new ApiError("TIMEOUT", "That link took too long to resolve. Please try again.");
      }
      throw error;
    }

    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    // Let Next.js handle its own control-flow errors.
    unstable_rethrow(error);
    return errorResponse(error);
  }
}
