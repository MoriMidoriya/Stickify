"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import type { LoadedMedia } from "@/lib/media/loadMedia";
import { snapshot } from "@/lib/project/restore";
import {
  MAX_STORED_SOURCE_BYTES,
  deleteClip,
  deleteProject,
  getCurrentProject,
  listProjects,
  loadProject,
  loadStickers,
  pruneProjects,
  requestPersistence,
  saveClip,
  saveRecord,
  saveSource,
  saveSticker,
  setCurrentProject,
  type LoadedProject,
  type ProjectRecord,
} from "@/lib/project/store";
import { INITIAL_PICTURE, type StickerProject } from "@/lib/project/types";
import { newSoundId } from "@/lib/sound/types";

/** A finished sticker in the "Recent stickers" list. */
export interface RecentSticker {
  record: ProjectRecord;
  /** Object URL of the sticker, or null if its picture was lost. */
  url: string | null;
}

/**
 * Saved stickers: keeps the open sticker's files and settings in IndexedDB so
 * it can be reopened and edited again, and lists the finished ones.
 *
 * Saving is best effort. If the browser refuses storage (private browsing, a
 * full disk) the editor keeps working; the sticker just can't be reopened.
 */
export function useProjects(packProjectIds: readonly string[]) {
  const [recent, setRecent] = useState<RecentSticker[]>([]);
  const records = useRef(new Map<string, ProjectRecord>());
  /** "<project>:<clip>" for every added sound already written to disk. */
  const storedClips = useRef(new Set<string>());
  const urls = useRef(new Map<string, string>());
  const current = useRef<string | null>(null);
  const packIds = useRef(packProjectIds);
  const warned = useRef(false);
  /** Writes run one after another, so a later save can never land before an earlier one. */
  const queue = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    packIds.current = packProjectIds;
  });

  /** Projects that must never be deleted to make room: the open one and those in the pack. */
  function keep(): Set<string> {
    const ids = new Set(packIds.current);
    if (current.current) ids.add(current.current);
    return ids;
  }

  function enqueue(work: () => Promise<void>, warnOnFailure = false): Promise<void> {
    queue.current = queue.current.then(work).catch((error) => {
      if (!warnOnFailure || warned.current) return;
      warned.current = true;
      console.error(error);
      toast.warning("This browser couldn't save the sticker for editing later. It still works for now.");
    });
    return queue.current;
  }

  async function refresh(): Promise<void> {
    const all = await listProjects();
    records.current = new Map(all.map((record) => [record.id, record]));
    const finished = all.filter((record) => record.finished);
    const stickers = await loadStickers(finished.map((record) => record.id));

    const next = new Map<string, string>();
    for (const record of finished) {
      const blob = stickers.get(record.id);
      if (blob) next.set(record.id, URL.createObjectURL(blob));
    }
    const previous = urls.current;
    urls.current = next;
    setRecent(finished.map((record) => ({ record, url: next.get(record.id) ?? null })));
    // Released a moment later, once the list shows the new thumbnails.
    setTimeout(() => previous.forEach((url) => URL.revokeObjectURL(url)), 1000);
  }

  useEffect(() => {
    const held = urls;
    enqueue(refresh);
    return () => held.current.forEach((url) => URL.revokeObjectURL(url));
  }, []);

  async function writeClips(id: string, project: StickerProject): Promise<void> {
    for (const clip of project.clips) {
      const key = `${id}:${clip.id}`;
      if (storedClips.current.has(key)) continue;
      await saveClip(id, clip.id, clip.blob, keep());
      storedClips.current.add(key);
    }
    // Sounds that were removed or replaced no longer need their files.
    const wanted = new Set(project.clips.map((clip) => `${id}:${clip.id}`));
    for (const key of [...storedClips.current]) {
      if (!key.startsWith(`${id}:`) || wanted.has(key)) continue;
      await deleteClip(id, key.slice(id.length + 1));
      storedClips.current.delete(key);
    }
  }

  /** Start a draft for a newly opened file. Returns the new project's id. */
  function begin(media: LoadedMedia, source: Blob): string {
    const id = newSoundId();
    const now = Date.now();
    const record: ProjectRecord = {
      id,
      name: media.name,
      createdAt: now,
      updatedAt: now,
      animated: media.kind !== "still",
      picture: INITIAL_PICTURE,
      sound: { layers: [], evenLoudness: false },
      clips: [],
      source: {
        name: media.name,
        type: source.type,
        size: source.size,
        stored: source.size <= MAX_STORED_SOURCE_BYTES,
      },
      finished: false,
      hasSound: false,
    };
    records.current.set(id, record);
    current.current = id;
    enqueue(async () => {
      // Drafts that were never turned into a sticker make way for this one.
      await pruneProjects(keep());
      await saveRecord(record, keep());
      if (record.source.stored) await saveSource(id, source, keep());
      await setCurrentProject(id);
    });
    return id;
  }

  /** Make a reopened project the current one. */
  function adopt(id: string): void {
    current.current = id;
    enqueue(() => setCurrentProject(id));
  }

  /** Save the settings (and any newly added sound) of the open project. */
  function autosave(id: string, project: StickerProject): void {
    const base = records.current.get(id);
    if (!base) return;
    const record: ProjectRecord = { ...base, ...snapshot(project) };
    records.current.set(id, record);
    enqueue(async () => {
      await writeClips(id, project);
      await saveRecord(record, keep());
    });
  }

  /** Record a successful "Create sticker": the project becomes a recent sticker. */
  function finish(id: string, project: StickerProject, sticker: Blob, hasSound: boolean): void {
    const base = records.current.get(id);
    if (!base) return;
    const record: ProjectRecord = {
      ...base,
      ...snapshot(project),
      finished: true,
      hasSound,
      updatedAt: Date.now(),
    };
    records.current.set(id, record);
    enqueue(async () => {
      requestPersistence();
      await writeClips(id, project);
      await saveSticker(id, sticker, keep());
      await saveRecord(record, keep());
      await pruneProjects(keep());
      await refresh();
    }, true);
  }

  /** Read a saved project back, with its files. */
  async function load(id: string): Promise<LoadedProject | null> {
    await queue.current;
    const loaded = await loadProject(id);
    if (!loaded) return null;
    records.current.set(id, loaded.record);
    loaded.clips.forEach((_, clipId) => storedClips.current.add(`${id}:${clipId}`));
    return loaded;
  }

  /** Delete a saved project and its files. */
  function remove(id: string): Promise<void> {
    records.current.delete(id);
    if (current.current === id) current.current = null;
    return enqueue(async () => {
      await deleteProject(id);
      if ((await getCurrentProject()) === id) await setCurrentProject(null);
      await refresh();
    });
  }

  /** The project that was open when the page was last used, if it still exists. */
  async function lastOpen(): Promise<string | null> {
    try {
      await queue.current;
      return await getCurrentProject();
    } catch {
      return null;
    }
  }

  return { recent, begin, adopt, autosave, finish, load, remove, lastOpen };
}
