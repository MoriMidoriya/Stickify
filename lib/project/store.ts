import { createStore, del, delMany, entries, get, getMany, set, type UseStore } from "idb-keyval";
import type { SoundClipOrigin, SoundCredit, SoundSettings } from "@/lib/sound/types";
import type { PictureSettings } from "./types";

/**
 * Saved stickers ("projects"), kept in IndexedDB so a sticker can be reopened
 * and edited again: its source file, its settings, the sounds added to it and
 * the last sticker made from it.
 *
 * This is a second database next to the pack's, because idb-keyval allows one
 * object store per database. Each kind of data is its own record: settings are
 * small and rewritten as the user edits, files are large and written once.
 */

/** Source files larger than this aren't kept; the project asks for the file again when reopened. */
export const MAX_STORED_SOURCE_BYTES = 30 * 1024 * 1024;
/** How many finished projects are kept, not counting those in the pack. */
export const MAX_RECENT_PROJECTS = 20;

export interface StoredClipInfo {
  id: string;
  name: string;
  origin: SoundClipOrigin;
  duration: number;
  credit?: SoundCredit;
}

export interface ProjectRecord {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  animated: boolean;
  picture: PictureSettings;
  sound: SoundSettings;
  clips: StoredClipInfo[];
  source: {
    name: string;
    type: string;
    size: number;
    /** False when the file was too large to keep. */
    stored: boolean;
  };
  /** True once "Create sticker" has succeeded; until then the project is only a draft. */
  finished: boolean;
  /** Whether the finished sticker has sound, for the badge in the recent list. */
  hasSound: boolean;
}

export interface LoadedProject {
  record: ProjectRecord;
  /** Null when the source was too large to keep, or storage lost it. */
  source: Blob | null;
  /** The added sounds, by clip id. */
  clips: Map<string, Blob>;
}

const CURRENT_KEY = "current";
const recordKey = (id: string) => `project:${id}`;
const sourceKey = (id: string) => `source:${id}`;
const stickerKey = (id: string) => `sticker:${id}`;
const clipKey = (id: string, clipId: string) => `clip:${id}:${clipId}`;

let store: UseStore | null = null;

function db(): UseStore {
  // Created lazily: IndexedDB doesn't exist while the page is rendered on the server.
  store ??= createStore("stickify-projects", "projects");
  return store;
}

function isQuotaError(error: unknown): boolean {
  return (
    error instanceof DOMException &&
    (error.name === "QuotaExceededError" || error.name === "NS_ERROR_DOM_QUOTA_REACHED")
  );
}

/* ----------------------------------------------------------- pure rules */

/**
 * Which projects to delete to stay within the storage rules: unfinished
 * drafts go (except the one being edited), and of the finished ones the
 * `limit` most recent are kept. Anything in `keep` (the open project and
 * those in the pack) always stays and doesn't count towards the limit.
 */
export function projectsToPrune(
  records: readonly ProjectRecord[],
  keep: ReadonlySet<string>,
  limit = MAX_RECENT_PROJECTS,
): string[] {
  const removable = records.filter((record) => !keep.has(record.id));
  const drafts = removable.filter((record) => !record.finished);
  const finished = removable
    .filter((record) => record.finished)
    .sort((a, b) => b.updatedAt - a.updatedAt);
  return [...drafts, ...finished.slice(Math.max(0, limit))].map((record) => record.id);
}

/** The project to sacrifice when the disk is full: the least recently used one that may go. */
export function oldestRemovable(records: readonly ProjectRecord[], keep: ReadonlySet<string>): string | null {
  const candidates = records
    .filter((record) => !keep.has(record.id))
    .sort((a, b) => a.updatedAt - b.updatedAt);
  return candidates[0]?.id ?? null;
}

/* -------------------------------------------------------------- storage */

export async function listProjects(): Promise<ProjectRecord[]> {
  const all = await entries<string, unknown>(db());
  return all
    .filter(([key]) => typeof key === "string" && key.startsWith("project:"))
    .map(([, value]) => value as ProjectRecord)
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function deleteProject(id: string): Promise<void> {
  const all = await entries<string, unknown>(db());
  const clipPrefix = `clip:${id}:`;
  const keys = all
    .map(([key]) => key)
    .filter((key) => typeof key === "string" && key.startsWith(clipPrefix));
  await delMany([recordKey(id), sourceKey(id), stickerKey(id), ...keys], db());
}

/**
 * Write one record. If the disk is full, the oldest project that may go is
 * deleted and the write is tried again, rather than failing the save.
 */
async function write(key: string, value: unknown, keep: ReadonlySet<string>): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await set(key, value, db());
      return;
    } catch (error) {
      if (!isQuotaError(error) || attempt >= 5) throw error;
      const victim = oldestRemovable(await listProjects(), keep);
      if (!victim) throw error;
      await deleteProject(victim);
    }
  }
}

/** Save a project's settings. Cheap; called as the user edits. */
export function saveRecord(record: ProjectRecord, keep: ReadonlySet<string>): Promise<void> {
  return write(recordKey(record.id), record, keep);
}

export function saveSource(id: string, source: Blob, keep: ReadonlySet<string>): Promise<void> {
  return write(sourceKey(id), source, keep);
}

export function saveClip(id: string, clipId: string, clip: Blob, keep: ReadonlySet<string>): Promise<void> {
  return write(clipKey(id, clipId), clip, keep);
}

export function deleteClip(id: string, clipId: string): Promise<void> {
  return del(clipKey(id, clipId), db());
}

/** Save the latest sticker made from a project (also its thumbnail in the recent list). */
export function saveSticker(id: string, webp: Blob, keep: ReadonlySet<string>): Promise<void> {
  return write(stickerKey(id), webp, keep);
}

export async function loadStickers(ids: readonly string[]): Promise<Map<string, Blob>> {
  const blobs = await getMany<Blob | undefined>(ids.map(stickerKey), db());
  const out = new Map<string, Blob>();
  ids.forEach((id, index) => {
    const blob = blobs[index];
    if (blob instanceof Blob) out.set(id, blob);
  });
  return out;
}

export async function loadProject(id: string): Promise<LoadedProject | null> {
  const record = await get<ProjectRecord>(recordKey(id), db());
  if (!record) return null;
  const [source, ...clipBlobs] = await getMany<Blob | undefined>(
    [sourceKey(id), ...record.clips.map((clip) => clipKey(id, clip.id))],
    db(),
  );
  const clips = new Map<string, Blob>();
  record.clips.forEach((clip, index) => {
    const blob = clipBlobs[index];
    if (blob instanceof Blob) clips.set(clip.id, blob);
  });
  return { record, source: source instanceof Blob ? source : null, clips };
}

/** The project that was open when the page was last used, to restore it after a reload. */
export async function getCurrentProject(): Promise<string | null> {
  return (await get<string>(CURRENT_KEY, db())) ?? null;
}

export function setCurrentProject(id: string | null): Promise<void> {
  return id === null ? del(CURRENT_KEY, db()) : set(CURRENT_KEY, id, db());
}

/** Apply the storage rules. Returns the ids that were removed. */
export async function pruneProjects(keep: ReadonlySet<string>): Promise<string[]> {
  const doomed = projectsToPrune(await listProjects(), keep);
  for (const id of doomed) await deleteProject(id);
  return doomed;
}

let persistenceAsked = false;

/**
 * Ask the browser not to clear this site's data when space runs low. Browsers
 * decide by themselves (Chrome grants it to sites that are used often or
 * installed); either answer is fine.
 */
export function requestPersistence(): void {
  if (persistenceAsked) return;
  persistenceAsked = true;
  try {
    void navigator.storage?.persist?.().catch(() => {});
  } catch {
    // Not available here.
  }
}
