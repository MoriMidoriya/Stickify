import { unstable_rethrow } from "next/navigation";
import type { NextRequest } from "next/server";
import { ApiError, errorResponse } from "@/lib/server/errors";
import { assertRateLimit, assertSameOrigin } from "@/lib/server/guard";
import { limitedWebStream } from "@/lib/server/safeFetch";
import { FILE_ID_PATTERN, openTelegramFile } from "@/lib/server/telegram";

/**
 * GET /api/telegram/file?id=<file id>
 *
 * Streams one Telegram sticker file (or its thumbnail). Telegram's download
 * URLs contain the bot token, so the browser can never be given them directly.
 */

export const maxDuration = 30;

/** Telegram stickers are at most a few hundred KB; anything bigger isn't a sticker. */
const MAX_FILE_BYTES = 2 * 1024 * 1024;

export async function GET(request: NextRequest) {
  try {
    assertSameOrigin(request);
    // A set page loads up to ~120 thumbnails at once, so this limit is generous.
    assertRateLimit(request, "telegram-file", 600);

    const id = request.nextUrl.searchParams.get("id") ?? "";
    if (!FILE_ID_PATTERN.test(id)) {
      throw new ApiError("BAD_REQUEST", "Missing or invalid file id.");
    }

    const signal = AbortSignal.any([AbortSignal.timeout(25_000), request.signal]);
    const { response, contentType } = await openTelegramFile(id, signal);

    return new Response(limitedWebStream(response, MAX_FILE_BYTES), {
      status: 200,
      headers: {
        "Content-Type": contentType,
        // File ids never change what they point to.
        "Cache-Control": "private, max-age=604800, immutable",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "Cross-Origin-Resource-Policy": "same-origin",
        "X-Robots-Tag": "noindex",
      },
    });
  } catch (error) {
    unstable_rethrow(error);
    return errorResponse(error);
  }
}
