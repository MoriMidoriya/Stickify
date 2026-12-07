import { unstable_rethrow } from "next/navigation";
import type { NextRequest } from "next/server";
import { ApiError, errorResponse } from "@/lib/server/errors";
import { assertRateLimit, assertSameOrigin } from "@/lib/server/guard";
import { requireCloudConfig, sendSticker, verifyLinkToken } from "@/lib/server/whatsappCloud";

/**
 * POST /api/whatsapp/send
 *
 *   Header  X-Stickify-WhatsApp: <link token>
 *   Body    the sticker (WebP bytes)
 *
 * Delivers one sticker to the WhatsApp chat of whoever the token belongs to.
 * The token is only ever issued to someone who messaged the site's number, and
 * names that same person as the recipient, so this can't be used to message
 * anyone else. Nothing is stored: the file goes straight to WhatsApp.
 */

export const maxDuration = 30;

/** WhatsApp's own limit for an animated sticker, with a little slack for request framing. */
const MAX_STICKER_BYTES = 512_000;

function looksLikeWebP(bytes: Uint8Array): boolean {
  const tag = (offset: number) => String.fromCharCode(...bytes.subarray(offset, offset + 4));
  return bytes.length > 20 && tag(0) === "RIFF" && tag(8) === "WEBP";
}

export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    assertRateLimit(request, "whatsapp-send", 90);

    const config = requireCloudConfig();
    const session = verifyLinkToken(config, request.headers.get("x-stickify-whatsapp") ?? "");

    const declared = Number(request.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > MAX_STICKER_BYTES) {
      throw new ApiError("TOO_LARGE", "That sticker is over WhatsApp's 500 KB limit.");
    }
    const bytes = new Uint8Array(await request.arrayBuffer());
    if (bytes.length > MAX_STICKER_BYTES) {
      throw new ApiError("TOO_LARGE", "That sticker is over WhatsApp's 500 KB limit.");
    }
    if (!looksLikeWebP(bytes)) {
      throw new ApiError("UNSUPPORTED_MEDIA", "Only WebP stickers can be sent to WhatsApp.");
    }

    await sendSticker(config, session.waId, bytes);
    return Response.json(
      { ok: true, expiresAt: session.expiresAt },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    unstable_rethrow(error);
    return errorResponse(error);
  }
}
