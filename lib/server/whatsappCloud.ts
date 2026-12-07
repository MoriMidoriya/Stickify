import { createHmac, timingSafeEqual } from "node:crypto";
import { ApiError } from "./errors";

/**
 * WhatsApp Business Platform (Cloud API) client for the "send to my WhatsApp"
 * route: a visitor messages the site's WhatsApp number once, and the site can
 * then deliver their stickers to that chat as real sticker messages.
 *
 * Everything is stateless. WhatsApp only lets a business send free-form
 * messages to someone for 24 hours after that person's last message, so when a
 * message arrives the webhook answers with a link containing a signed token
 * (their WhatsApp id + when the 24 hours end). Presenting that token is what
 * authorises a delivery, and it can only ever deliver to its own owner.
 *
 * Required environment variables:
 *   WHATSAPP_PHONE_NUMBER_ID  id of the sending number (not the number itself)
 *   WHATSAPP_ACCESS_TOKEN     system-user access token
 *   WHATSAPP_APP_SECRET       Meta app secret, used to verify webhook calls
 *   WHATSAPP_VERIFY_TOKEN     any string; must match the one typed into Meta's webhook form
 */

const GRAPH_VERSION = "v23.0";

export interface CloudConfig {
  phoneNumberId: string;
  accessToken: string;
  appSecret: string;
  verifyToken: string;
  /** Base URL of the Graph API; only ever overridden by tests. */
  graphBase: string;
}

export function cloudConfig(): CloudConfig | null {
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();
  const accessToken = process.env.WHATSAPP_ACCESS_TOKEN?.trim();
  const appSecret = process.env.WHATSAPP_APP_SECRET?.trim();
  const verifyToken = process.env.WHATSAPP_VERIFY_TOKEN?.trim();
  if (!phoneNumberId || !accessToken || !appSecret || !verifyToken) return null;
  return {
    phoneNumberId,
    accessToken,
    appSecret,
    verifyToken,
    graphBase: process.env.WHATSAPP_GRAPH_BASE?.trim() || `https://graph.facebook.com/${GRAPH_VERSION}`,
  };
}

export function requireCloudConfig(): CloudConfig {
  const config = cloudConfig();
  if (!config) {
    throw new ApiError("NOT_CONFIGURED", "Sending to WhatsApp isn't switched on for this site.");
  }
  return config;
}

/* ------------------------------------------------------- webhook checks */

/** Verify Meta's `X-Hub-Signature-256: sha256=<hex>` header over the raw request body. */
export function isValidSignature(config: CloudConfig, rawBody: string, header: string | null): boolean {
  if (!header?.startsWith("sha256=")) return false;
  const expected = createHmac("sha256", config.appSecret).update(rawBody, "utf8").digest();
  let received: Buffer;
  try {
    received = Buffer.from(header.slice("sha256=".length), "hex");
  } catch {
    return false;
  }
  return received.length === expected.length && timingSafeEqual(received, expected);
}

/* ---------------------------------------------------------- link tokens */

/** WhatsApp's customer-service window, minus a margin for clock skew and slow taps. */
const WINDOW_SECONDS = 24 * 60 * 60 - 10 * 60;

function linkKey(config: CloudConfig): Buffer {
  // A key derived for this one purpose, so link tokens and webhook signatures never share one.
  return createHmac("sha256", config.appSecret).update("stickify-link-token-v1").digest();
}

function sign(config: CloudConfig, payload: string): string {
  return createHmac("sha256", linkKey(config)).update(payload).digest("base64url");
}

/** Token proving that `waId` messaged this number at `messageAtSeconds`. */
export function issueLinkToken(config: CloudConfig, waId: string, messageAtSeconds: number): string {
  const payload = Buffer.from(
    JSON.stringify({ w: waId, e: Math.floor(messageAtSeconds) + WINDOW_SECONDS }),
  ).toString("base64url");
  return `${payload}.${sign(config, payload)}`;
}

export interface LinkSession {
  waId: string;
  /** Unix seconds after which WhatsApp will refuse deliveries. */
  expiresAt: number;
}

/** Check a link token. Throws a user-facing error when it is forged or expired. */
export function verifyLinkToken(config: CloudConfig, token: string): LinkSession {
  const [payload, signature, extra] = token.split(".");
  const invalid = () =>
    new ApiError("FORBIDDEN", "That WhatsApp link isn't valid. Message the Stickify number again.");
  if (!payload || !signature || extra !== undefined) throw invalid();

  const expected = Buffer.from(sign(config, payload));
  const received = Buffer.from(signature);
  if (received.length !== expected.length || !timingSafeEqual(received, expected)) throw invalid();

  let data: unknown;
  try {
    data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    throw invalid();
  }
  const waId = (data as { w?: unknown }).w;
  const expiresAt = (data as { e?: unknown }).e;
  if (typeof waId !== "string" || !/^\d{6,20}$/.test(waId) || typeof expiresAt !== "number") {
    throw invalid();
  }
  if (expiresAt <= Date.now() / 1000) {
    throw new ApiError(
      "FORBIDDEN",
      "Your WhatsApp connection has expired (it lasts 24 hours). Message the Stickify number again.",
    );
  }
  return { waId, expiresAt };
}

/* ------------------------------------------------------------ Graph API */

interface GraphError {
  code?: number;
  message?: string;
}

async function graph(
  config: CloudConfig,
  path: string,
  body: BodyInit,
  contentType?: string,
): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await fetch(`${config.graphBase}/${config.phoneNumberId}/${path}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.accessToken}`,
        ...(contentType ? { "Content-Type": contentType } : {}),
      },
      body,
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new ApiError("UPSTREAM_ERROR", "Couldn't reach WhatsApp. Please try again.");
  }

  let data: Record<string, unknown> = {};
  try {
    data = (await response.json()) as Record<string, unknown>;
  } catch {
    // Non-JSON error page; handled by the status check below.
  }
  if (response.ok) return data;

  const error = (data.error ?? {}) as GraphError;
  // 131047: more than 24 hours since the person's last message.
  if (error.code === 131047) {
    throw new ApiError(
      "FORBIDDEN",
      "Your WhatsApp connection has expired (it lasts 24 hours). Message the Stickify number again.",
    );
  }
  if (response.status === 429 || error.code === 130429 || error.code === 131056) {
    throw new ApiError("RATE_LIMITED", "WhatsApp is rate-limiting deliveries. Try again in a minute.");
  }
  if (response.status === 401 || error.code === 190) {
    console.error("[stickify] WhatsApp rejected WHATSAPP_ACCESS_TOKEN");
    throw new ApiError("NOT_CONFIGURED", "Sending to WhatsApp isn't working on this site right now.");
  }
  console.error("[stickify] WhatsApp API error", response.status, error.code, error.message);
  throw new ApiError("UPSTREAM_ERROR", "WhatsApp refused that sticker. Please try again.");
}

/** Send a plain text message (used for the reply that carries the connect link). */
export async function sendText(config: CloudConfig, waId: string, text: string): Promise<void> {
  await graph(
    config,
    "messages",
    JSON.stringify({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: waId,
      type: "text",
      text: { preview_url: false, body: text },
    }),
    "application/json",
  );
}

/** Upload a WebP and send it as a sticker message. */
export async function sendSticker(config: CloudConfig, waId: string, webp: Uint8Array): Promise<void> {
  const form = new FormData();
  form.set("messaging_product", "whatsapp");
  form.set("type", "image/webp");
  form.set("file", new Blob([webp as Uint8Array<ArrayBuffer>], { type: "image/webp" }), "sticker.webp");
  const uploaded = await graph(config, "media", form);
  const mediaId = typeof uploaded.id === "string" ? uploaded.id : null;
  if (!mediaId) throw new ApiError("UPSTREAM_ERROR", "WhatsApp didn't accept that sticker file.");

  await graph(
    config,
    "messages",
    JSON.stringify({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: waId,
      type: "sticker",
      sticker: { id: mediaId },
    }),
    "application/json",
  );
}
