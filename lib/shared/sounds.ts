import type { ApiFailure } from "./types";

/**
 * The sound library (Myinstants), shared between the API routes and the
 * browser. Their API terms shape what is kept: nothing is stored, each sound
 * links back to its own page, and results aren't mixed with other sources.
 */

export interface LibrarySound {
  name: string;
  /** Identifies the sound on myinstants.com. */
  slug: string;
  /** Direct MP3 URL on myinstants.com. */
  sound: string;
  /** Hex colour of the sound's button, without "#". */
  color: string;
  /** The sound's own page, linked next to it as its attribution. */
  pageUrl: string;
}

export interface SoundSearchSuccess {
  ok: true;
  items: LibrarySound[];
  hasMore: boolean;
}

export type SoundSearchResponse = SoundSearchSuccess | ApiFailure;

export const LIBRARY_NAME = "Myinstants";
export const LIBRARY_HOME = "https://www.myinstants.com/";
/** Their API has no regional list, so "trending" is a link to their own page. */
export const LIBRARY_TRENDING = "https://www.myinstants.com/en/index/in/";

/**
 * Only MP3 files directly inside Myinstants' own sounds folder are ever
 * fetched: no query, no sub-folders, and no encoded slashes that a server
 * might decode into one.
 */
export const LIBRARY_SOUND_PATTERN =
  /^https:\/\/www\.myinstants\.com\/media\/sounds\/(?!.*%(?:2f|5c))[^/?#\\]+\.mp3$/i;
export const LIBRARY_SLUG_PATTERN = /^[a-z0-9][a-z0-9_-]{0,150}$/i;
/** Their largest sounds are well under this; anything bigger isn't a sticker sound. */
export const LIBRARY_MAX_BYTES = 3 * 1024 * 1024;

export function libraryPageUrl(slug: string): string {
  return `https://www.myinstants.com/en/instant/${slug}/`;
}

/**
 * The slug in a link to a sound's page, as copied by the link icon under each
 * sound on myinstants.com (".../en/instant/vine-boom-sound-70972/"), or null
 * if the text is anything else.
 */
export function parseLibraryLink(text: string): string | null {
  let url: URL;
  try {
    url = new URL(text.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.hostname !== "www.myinstants.com" && url.hostname !== "myinstants.com") return null;
  const match = /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?instant\/([^/]+)\/?$/i.exec(url.pathname);
  if (!match) return null;
  return LIBRARY_SLUG_PATTERN.test(match[1]) ? match[1] : null;
}
