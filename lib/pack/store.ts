import { createStore, del, get, getMany, set, type UseStore } from "idb-keyval";

/**
 * The sticker pack tray, persisted in IndexedDB so it survives reloads.
 * Each sticker is its own record, so adding one never rewrites the others.
 */

export interface PackSticker {
  id: string;
  name: string;
  animated: boolean;
  /** Size of the WebP in bytes. */
  size: number;
  createdAt: number;
  webp: ArrayBuffer;
  /** 96x96 PNG, used as the pack's tray icon. */
  tray: ArrayBuffer;
  /** Emoji WhatsApp files this sticker under (carried over from Telegram sets). */
  emoji?: string;
  /** The saved project this sticker was made from, so it can be edited again. */
  projectId?: string;
  /**
   * The sticker's sound as an audio file. Pack files can't carry it yet (it
   * goes into the .zip export next to the sticker); it is kept here so sound
   * can be added to packs the day WhatsApp allows it.
   */
  sound?: ArrayBuffer;
  soundExtension?: "m4a" | "wav";
}

export interface PackMeta {
  title: string;
  author: string;
}

export const DEFAULT_PACK_META: PackMeta = { title: "My Stickify pack", author: "Stickify" };

/** WhatsApp accepts packs of 3 to 30 stickers. */
export const PACK_MIN = 3;
export const PACK_MAX = 30;

const ORDER_KEY = "order";
const META_KEY = "meta";
const stickerKey = (id: string) => `sticker:${id}`;

let store: UseStore | null = null;

function db(): UseStore {
  // Created lazily: IndexedDB doesn't exist while the page is rendered on the server.
  store ??= createStore("stickify", "pack");
  return store;
}

export async function loadPack(): Promise<{ stickers: PackSticker[]; meta: PackMeta }> {
  const [order, meta] = await Promise.all([
    get<string[]>(ORDER_KEY, db()),
    get<PackMeta>(META_KEY, db()),
  ]);
  const ids = order ?? [];
  const records = await getMany<PackSticker | undefined>(ids.map(stickerKey), db());
  return {
    stickers: records.filter((record): record is PackSticker => !!record),
    meta: { ...DEFAULT_PACK_META, ...meta },
  };
}

export async function addToPack(sticker: PackSticker, order: string[]): Promise<void> {
  await set(stickerKey(sticker.id), sticker, db());
  await set(ORDER_KEY, order, db());
}

/** Overwrite a sticker that is already in the pack, keeping its place. */
export async function replaceInPack(sticker: PackSticker): Promise<void> {
  await set(stickerKey(sticker.id), sticker, db());
}

export async function removeFromPack(id: string, order: string[]): Promise<void> {
  await set(ORDER_KEY, order, db());
  await del(stickerKey(id), db());
}

export async function clearPack(ids: string[]): Promise<void> {
  await set(ORDER_KEY, [], db());
  await Promise.all(ids.map((id) => del(stickerKey(id), db())));
}

export async function savePackMeta(meta: PackMeta): Promise<void> {
  await set(META_KEY, meta, db());
}
