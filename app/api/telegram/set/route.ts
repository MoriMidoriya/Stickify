import { unstable_rethrow } from "next/navigation";
import type { NextRequest } from "next/server";
import { ApiError, errorResponse } from "@/lib/server/errors";
import { assertRateLimit, assertSameOrigin } from "@/lib/server/guard";
import { SET_NAME_PATTERN, getStickerSet } from "@/lib/server/telegram";

/**
 * GET /api/telegram/set?name=<set short name>
 *
 * Lists the stickers of a Telegram set (the part after t.me/addstickers/).
 * Each sticker carries a file id that /api/telegram/file can download.
 */

export const maxDuration = 30;

export async function GET(request: NextRequest) {
  try {
    assertSameOrigin(request);
    assertRateLimit(request, "telegram-set", 20);

    const name = request.nextUrl.searchParams.get("name") ?? "";
    if (!SET_NAME_PATTERN.test(name)) {
      throw new ApiError("INVALID_URL", "That doesn't look like a Telegram sticker set link.");
    }

    const signal = AbortSignal.any([AbortSignal.timeout(20_000), request.signal]);
    const set = await getStickerSet(name, signal);
    return Response.json(set, { headers: { "Cache-Control": "private, max-age=300" } });
  } catch (error) {
    unstable_rethrow(error);
    return errorResponse(error);
  }
}
