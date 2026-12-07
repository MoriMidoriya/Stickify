import {
  LIBRARY_SLUG_PATTERN,
  LIBRARY_SOUND_PATTERN,
  libraryPageUrl,
  type LibrarySound,
} from "@/lib/shared/sounds";
import { ApiError } from "./errors";
import { API_UA, fetchJson } from "./safeFetch";

/**
 * Myinstants' official JSON API (no key needed). It doesn't allow
 * cross-origin reads, which is the only reason these requests go through the
 * server. Nothing is stored: every search is passed straight through.
 */

const API_BASE = "https://www.myinstants.com/api/v1/instants/";
const UNREACHABLE = "The sound library isn't reachable right now. Use the Myinstants link below instead.";

function toSound(raw: unknown): LibrarySound | null {
  if (typeof raw !== "object" || raw === null) return null;
  const { name, slug, sound, color } = raw as Record<string, unknown>;
  if (typeof name !== "string" || typeof slug !== "string" || typeof sound !== "string") return null;
  if (!LIBRARY_SLUG_PATTERN.test(slug)) return null;

  let soundUrl: string;
  try {
    // The API returns absolute URLs today; a relative one would still resolve.
    soundUrl = new URL(sound, API_BASE).toString();
  } catch {
    return null;
  }
  if (!LIBRARY_SOUND_PATTERN.test(soundUrl)) return null;

  return {
    name: name.trim().slice(0, 120) || slug,
    slug,
    sound: soundUrl,
    color: typeof color === "string" && /^[0-9a-f]{6}$/i.test(color) ? color : "8696a0",
    pageUrl: libraryPageUrl(slug),
  };
}

async function request(url: string, signal: AbortSignal): Promise<{ status: number; data: unknown }> {
  const { status, data } = await fetchJson(url, {
    signal,
    headers: { "user-agent": API_UA },
    maxBytes: 512 * 1024,
  });
  if (status === 429) {
    throw new ApiError("RATE_LIMITED", "The sound library is busy. Give it a minute and try again.");
  }
  if (status !== 200 && status !== 404) throw new ApiError("UPSTREAM_ERROR", UNREACHABLE);
  return { status, data };
}

export async function searchLibrary(
  query: string,
  page: number,
  signal: AbortSignal,
): Promise<{ items: LibrarySound[]; hasMore: boolean }> {
  const url = new URL(API_BASE);
  url.searchParams.set("format", "json");
  url.searchParams.set("name", query);
  url.searchParams.set("page", String(page));

  const { status, data } = await request(url.toString(), signal);
  // Asking for a page past the last one answers 404.
  if (status === 404) return { items: [], hasMore: false };
  if (typeof data !== "object" || data === null) throw new ApiError("UPSTREAM_ERROR", UNREACHABLE);

  const { results, next } = data as { results?: unknown; next?: unknown };
  if (!Array.isArray(results)) throw new ApiError("UPSTREAM_ERROR", UNREACHABLE);
  const items = results.flatMap((raw) => toSound(raw) ?? []);
  return { items, hasMore: typeof next === "string" && next.length > 0 };
}

export async function getLibrarySound(slug: string, signal: AbortSignal): Promise<LibrarySound> {
  const { status, data } = await request(`${API_BASE}${encodeURIComponent(slug)}/?format=json`, signal);
  const item = status === 200 ? toSound(data) : null;
  if (!item) throw new ApiError("NOT_FOUND", "Couldn't find that sound on Myinstants.");
  return item;
}
