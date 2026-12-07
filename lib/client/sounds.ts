import {
  LIBRARY_MAX_BYTES,
  type LibrarySound,
  type SoundSearchResponse,
  type SoundSearchSuccess,
} from "@/lib/shared/sounds";
import { UserError } from "./api";

/** Browser side of the sound library: search, look up a pasted link, fetch a chosen sound. */

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

async function call(query: string, signal?: AbortSignal): Promise<SoundSearchSuccess> {
  let response: Response;
  try {
    response = await fetch(`/api/sounds/search?${query}`, { signal });
  } catch (error) {
    if (isAbort(error)) throw error;
    throw new UserError("Couldn't reach the server. Check your connection and try again.");
  }
  let payload: SoundSearchResponse | null = null;
  try {
    payload = (await response.json()) as SoundSearchResponse;
  } catch {
    payload = null;
  }
  if (!payload) throw new UserError("The sound search didn't answer. Please try again.");
  if (!payload.ok) throw new UserError(payload.error.message, payload.error.code);
  return payload;
}

export function searchSounds(query: string, page: number, signal?: AbortSignal): Promise<SoundSearchSuccess> {
  return call(`q=${encodeURIComponent(query)}&page=${page}`, signal);
}

/** The sound behind a pasted Myinstants link. */
export async function lookupSound(slug: string, signal?: AbortSignal): Promise<LibrarySound> {
  const { items } = await call(`slug=${encodeURIComponent(slug)}`, signal);
  if (!items[0]) throw new UserError("Couldn't find that sound on Myinstants.", "NOT_FOUND");
  return items[0];
}

/** Fetch the MP3 of a sound the user chose, through this site's own server. */
export async function downloadSound(item: LibrarySound, signal?: AbortSignal): Promise<Blob> {
  let response: Response;
  try {
    response = await fetch(`/api/sounds/file?u=${encodeURIComponent(item.sound)}`, { signal });
  } catch (error) {
    if (isAbort(error)) throw error;
    throw new UserError("Couldn't download that sound. Check your connection and try again.");
  }
  if (!response.ok) {
    let message = "Couldn't download that sound. Open its page and use Download MP3 instead.";
    try {
      const payload = (await response.json()) as SoundSearchResponse;
      if (!payload.ok) message = payload.error.message;
    } catch {
      // Not JSON (for example a platform timeout page); keep the default message.
    }
    throw new UserError(message);
  }
  let blob: Blob;
  try {
    blob = await response.blob();
  } catch (error) {
    if (isAbort(error)) throw error;
    throw new UserError("The download was interrupted. Please try again.");
  }
  if (blob.size === 0 || blob.size > LIBRARY_MAX_BYTES) {
    throw new UserError("That sound couldn't be downloaded. Open its page and use Download MP3 instead.");
  }
  return new Blob([blob], { type: "audio/mpeg" });
}
