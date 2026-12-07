"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  DEFAULT_PACK_META,
  PACK_MAX,
  addToPack,
  clearPack,
  loadPack,
  removeFromPack,
  replaceInPack,
  savePackMeta,
  type PackMeta,
  type PackSticker,
} from "@/lib/pack/store";
import type { SoundFile } from "@/lib/sound/encode";
import type { StickerResult } from "@/lib/stickerConverter";
import type { PackEntry } from "./PackTray";

/** What links a pack sticker back to the editor: its saved project and its sound. */
export interface PackExtra {
  projectId?: string;
  sound?: SoundFile | null;
}

function newId(): string {
  return typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

/**
 * The sticker pack tray: state, thumbnails and persistence in IndexedDB.
 * The tray keeps working in memory if the browser refuses storage.
 */
export function usePack() {
  const [entries, setEntries] = useState<PackEntry[]>([]);
  const [meta, setMeta] = useState<PackMeta>(DEFAULT_PACK_META);
  // Mirrors `entries` so callbacks that outlive a render always see the latest tray.
  const latest = useRef<PackEntry[]>([]);
  const storageWarned = useRef(false);

  function update(next: PackEntry[]) {
    latest.current = next;
    setEntries(next);
  }

  function persist(work: Promise<void>) {
    work.catch(() => {
      if (storageWarned.current) return;
      storageWarned.current = true;
      toast.warning("This browser couldn't save the pack. It will be lost when you close the tab.");
    });
  }

  // Restore the saved pack, and release thumbnail URLs when leaving the page.
  useEffect(() => {
    let cancelled = false;
    loadPack()
      .then(({ stickers, meta: savedMeta }) => {
        if (cancelled) return;
        const restored = stickers.map((sticker) => ({
          sticker,
          url: URL.createObjectURL(new Blob([sticker.webp], { type: "image/webp" })),
        }));
        latest.current = restored;
        setEntries(restored);
        setMeta(savedMeta);
      })
      .catch(() => {
        // Storage is unavailable (for example in private browsing): start with an empty tray.
      });
    return () => {
      cancelled = true;
      latest.current.forEach((entry) => URL.revokeObjectURL(entry.url));
    };
  }, []);

  async function toRecord(
    id: string,
    made: StickerResult,
    name: string,
    emoji: string | undefined,
    extra: PackExtra,
  ): Promise<PackSticker> {
    return {
      id,
      name,
      animated: made.animated,
      size: made.size,
      createdAt: Date.now(),
      webp: await made.blob.arrayBuffer(),
      tray: await made.trayIcon.arrayBuffer(),
      emoji,
      projectId: extra.projectId,
      sound: extra.sound ? await extra.sound.blob.arrayBuffer() : undefined,
      soundExtension: extra.sound?.extension,
    };
  }

  /** Add a finished sticker. Returns its id, or null when the tray is full. */
  async function add(
    made: StickerResult,
    name: string,
    emoji?: string,
    extra: PackExtra = {},
  ): Promise<string | null> {
    if (latest.current.length >= PACK_MAX) return null;
    const record = await toRecord(newId(), made, name, emoji, extra);
    // Re-check: another add may have finished while the bytes were being read.
    if (latest.current.length >= PACK_MAX) return null;
    const next = [...latest.current, { sticker: record, url: URL.createObjectURL(made.blob) }];
    update(next);
    persist(addToPack(record, next.map((entry) => entry.sticker.id)));
    return record.id;
  }

  /**
   * Swap a sticker in the pack for a newer version of itself, in the same
   * place. Returns false when that sticker is no longer in the pack.
   */
  async function replace(id: string, made: StickerResult, name: string, extra: PackExtra = {}): Promise<boolean> {
    const existing = latest.current.find((entry) => entry.sticker.id === id);
    if (!existing) return false;
    const record = await toRecord(id, made, name, existing.sticker.emoji, extra);
    record.createdAt = existing.sticker.createdAt;
    if (!latest.current.some((entry) => entry.sticker.id === id)) return false;
    URL.revokeObjectURL(existing.url);
    update(
      latest.current.map((entry) =>
        entry.sticker.id === id ? { sticker: record, url: URL.createObjectURL(made.blob) } : entry,
      ),
    );
    persist(replaceInPack(record));
    return true;
  }

  function remove(id: string) {
    const removed = latest.current.find((entry) => entry.sticker.id === id);
    if (!removed) return;
    URL.revokeObjectURL(removed.url);
    const next = latest.current.filter((entry) => entry.sticker.id !== id);
    update(next);
    persist(removeFromPack(id, next.map((entry) => entry.sticker.id)));
  }

  function clear() {
    const ids = latest.current.map((entry) => entry.sticker.id);
    latest.current.forEach((entry) => URL.revokeObjectURL(entry.url));
    update([]);
    persist(clearPack(ids));
  }

  function changeMeta(next: PackMeta) {
    setMeta(next);
    persist(savePackMeta(next));
  }

  return {
    entries,
    meta,
    add,
    replace,
    remove,
    clear,
    changeMeta,
    /** How many more stickers fit. */
    room: PACK_MAX - entries.length,
  };
}
