import { timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import { cloudConfig, isValidSignature, issueLinkToken, sendText } from "@/lib/server/whatsappCloud";

/**
 * Webhook for the WhatsApp Business Platform (Cloud API).
 *
 *   GET   Meta's one-time verification handshake when the webhook is saved.
 *   POST  Incoming messages. Whoever messages the number gets a reply with a
 *         personal link that connects this site to their chat for 24 hours.
 *
 * Called by Meta's servers, so the same-origin guard used by the other routes
 * does not apply; requests are authenticated by their HMAC signature instead.
 */

export const maxDuration = 30;

/** Ignore redelivered events for messages older than this. */
const MAX_MESSAGE_AGE_SECONDS = 10 * 60;

function sameString(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export async function GET(request: NextRequest) {
  const config = cloudConfig();
  if (!config) return new Response("WhatsApp delivery is not configured", { status: 503 });

  const params = request.nextUrl.searchParams;
  const verified =
    params.get("hub.mode") === "subscribe" &&
    sameString(params.get("hub.verify_token") ?? "", config.verifyToken);
  if (!verified) return new Response("Forbidden", { status: 403 });

  return new Response(params.get("hub.challenge") ?? "", {
    status: 200,
    headers: { "Content-Type": "text/plain", "Cache-Control": "no-store" },
  });
}

interface IncomingMessage {
  from: string;
  timestamp: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** Pull the messages addressed to our number out of a webhook event. */
function incomingMessages(event: unknown, phoneNumberId: string): IncomingMessage[] {
  const found: IncomingMessage[] = [];
  if (!isRecord(event) || !Array.isArray(event.entry)) return found;

  for (const entry of event.entry) {
    if (!isRecord(entry) || !Array.isArray(entry.changes)) continue;
    for (const change of entry.changes) {
      const value = isRecord(change) && isRecord(change.value) ? change.value : null;
      if (!value || !Array.isArray(value.messages)) continue;
      const metadata = isRecord(value.metadata) ? value.metadata : {};
      if (metadata.phone_number_id !== phoneNumberId) continue;

      for (const message of value.messages) {
        if (!isRecord(message) || typeof message.from !== "string") continue;
        const timestamp = Number(message.timestamp);
        if (/^\d{6,20}$/.test(message.from) && Number.isFinite(timestamp)) {
          found.push({ from: message.from, timestamp });
        }
      }
    }
  }
  return found;
}

export async function POST(request: NextRequest) {
  const config = cloudConfig();
  if (!config) return new Response("WhatsApp delivery is not configured", { status: 503 });

  const raw = await request.text();
  if (!isValidSignature(config, raw, request.headers.get("x-hub-signature-256"))) {
    return new Response("Invalid signature", { status: 401 });
  }

  let event: unknown;
  try {
    event = JSON.parse(raw);
  } catch {
    return new Response("Bad request", { status: 400 });
  }

  const origin = process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/+$/, "") || request.nextUrl.origin;
  const now = Date.now() / 1000;
  // One reply per sender, even if they sent several messages at once.
  const latestBySender = new Map<string, number>();
  for (const message of incomingMessages(event, config.phoneNumberId)) {
    if (now - message.timestamp > MAX_MESSAGE_AGE_SECONDS) continue;
    latestBySender.set(message.from, Math.max(latestBySender.get(message.from) ?? 0, message.timestamp));
  }

  await Promise.all(
    [...latestBySender].map(async ([waId, timestamp]) => {
      const link = `${origin}/?wa=${issueLinkToken(config, waId, timestamp)}`;
      try {
        await sendText(
          config,
          waId,
          `Stickify is connected to this chat for the next 24 hours.\n\n` +
            `Tap this link, in the browser where you made your stickers, to send them here:\n${link}`,
        );
      } catch (error) {
        // Meta retries on a non-200 response, which would only repeat the failure.
        console.error("[stickify] couldn't send the WhatsApp connect link", error);
      }
    }),
  );

  return new Response("OK", { status: 200 });
}
