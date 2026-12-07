import { preparePack } from "./export";
import type { PackMeta, PackSticker } from "./store";

/**
 * The sticker pack document WhatsApp for iPhone imports.
 *
 * A sticker app on iOS hands a pack to WhatsApp by placing this JSON on the
 * system clipboard under the private type `net.whatsapp.third-party.sticker-pack`
 * and then opening `whatsapp://stickerPack`. The field names below are the ones
 * WhatsApp's own sample app writes (github.com/WhatsApp/stickers, iOS,
 * StickerPack.swift / Interoperability.swift).
 */
export interface WhatsAppIosPack {
  identifier: string;
  name: string;
  publisher: string;
  /** Base64 PNG, 96x96. */
  tray_image: string;
  animated_sticker_pack?: true;
  stickers: Array<{
    /** Base64 WebP, 512x512. */
    image_data: string;
    emojis: string[];
  }>;
}

/** Pasteboard type WhatsApp reads the pack from. */
export const WHATSAPP_PASTEBOARD_TYPE = "net.whatsapp.third-party.sticker-pack";
/** Opening this makes WhatsApp look at the clipboard and offer the pack. */
export const WHATSAPP_IMPORT_URL = "whatsapp://stickerPack";

const DEFAULT_EMOJI = "\u{1F600}";

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk));
  }
  return btoa(binary);
}

/** WhatsApp identifiers: letters, digits, "_", "-", "." and spaces, at most 128 characters. */
function identifierFor(meta: PackMeta, stickers: PackSticker[]): string {
  const slug = meta.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 60);
  // A different set of stickers must get a different id, or WhatsApp treats it as already added.
  const stamp = stickers.reduce((sum, sticker) => (sum * 31 + sticker.createdAt) % 2147483647, 7);
  return `stickify_${slug || "pack"}_${stamp.toString(36)}`;
}

export function buildWhatsAppIosPack(stickers: PackSticker[], meta: PackMeta): WhatsAppIosPack {
  const prepared = preparePack(stickers);
  return {
    identifier: identifierFor(meta, stickers),
    name: meta.title.trim() || "Stickify pack",
    publisher: meta.author.trim() || "Stickify",
    tray_image: toBase64(new Uint8Array(stickers[0].tray)),
    ...(prepared.animated ? { animated_sticker_pack: true as const } : {}),
    stickers: prepared.files.map((bytes, index) => ({
      image_data: toBase64(bytes),
      emojis: [stickers[index].emoji || DEFAULT_EMOJI],
    })),
  };
}
