"use client";

import { ExternalLink, Loader2, Pause, Play, Search, TrendingUp, X } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { UserError } from "@/lib/client/api";
import { searchSounds } from "@/lib/client/sounds";
import {
  LIBRARY_HOME,
  LIBRARY_NAME,
  LIBRARY_TRENDING,
  type LibrarySound,
} from "@/lib/shared/sounds";
import { Button } from "../ui";

interface SoundLibraryProps {
  /** False when in-app search is switched off; the manual route is shown on its own. */
  searchEnabled: boolean;
  disabled: boolean;
  /** Slug of the sound being downloaded right now, if any. */
  adding: string | null;
  onUse: (item: LibrarySound) => void;
  onClose: () => void;
}

type SearchState =
  | { status: "idle" }
  | { status: "loading"; query: string }
  | { status: "ready"; query: string; items: LibrarySound[]; page: number; hasMore: boolean; more: boolean }
  | { status: "error"; message: string; unreachable: boolean };

const linkClass = "font-medium text-accent underline underline-offset-2 hover:text-accent-strong";

/** Required by Myinstants' API terms wherever their results are shown. */
function PoweredBy() {
  return (
    <a
      href={LIBRARY_HOME}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-1.5 text-xs text-muted hover:text-fg"
    >
      {/* Their logo, served by them. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="https://www.myinstants.com/media/favicon-96x96.png"
        alt=""
        width={16}
        height={16}
        loading="lazy"
        referrerPolicy="no-referrer"
        className="size-4 rounded-sm"
      />
      Powered by {LIBRARY_NAME}
    </a>
  );
}

/** The route that always works: find the sound on their site, bring it here. */
function ManualSteps() {
  return (
    <div className="rounded-lg border border-line bg-surface p-3">
      <p className="text-xs font-medium text-fg">Or pick a sound on their site</p>
      <ol className="mt-2 list-decimal space-y-1.5 pl-4 text-xs leading-5 text-muted">
        <li>
          Tap{" "}
          <a href={LIBRARY_HOME} target="_blank" rel="noopener noreferrer" className={linkClass}>
            Open {LIBRARY_NAME}
          </a>{" "}
          and find a sound.
        </li>
        <li>
          Tap the link icon under the sound, come back here and paste the link anywhere on this page.
          Or open the sound and tap <strong className="text-fg">Download MP3</strong>.
        </li>
        <li>
          For a downloaded file, tap <strong className="text-fg">Audio file</strong> above and pick it.
        </li>
      </ol>
    </div>
  );
}

/**
 * Search Myinstants and add one of its sounds to the sticker. Results come
 * from their official API and are shown on their own, with a link to each
 * sound's page; nothing is stored.
 */
export function SoundLibrary({ searchEnabled, disabled, adding, onUse, onClose }: SoundLibraryProps) {
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState<SearchState>({ status: "idle" });
  const [playing, setPlaying] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);

  // Stop any preview and pending search when the panel closes.
  useEffect(() => {
    return () => {
      request.current?.abort();
      audio.current?.pause();
      audio.current = null;
    };
  }, []);

  function stopPreview() {
    audio.current?.pause();
    audio.current = null;
    setPlaying(null);
  }

  /** Previews play straight from myinstants.com, exactly as on their site. */
  function togglePreview(item: LibrarySound) {
    if (playing === item.slug) {
      stopPreview();
      return;
    }
    audio.current?.pause();
    const player = new Audio(item.sound);
    player.onended = () => {
      if (audio.current === player) stopPreview();
    };
    player.onerror = () => {
      if (audio.current === player) stopPreview();
    };
    audio.current = player;
    setPlaying(item.slug);
    player.play().catch(() => {
      if (audio.current === player) stopPreview();
    });
  }

  async function run(text: string, page: number, earlier: LibrarySound[]) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setSearch(
      page === 1
        ? { status: "loading", query: text }
        : { status: "ready", query: text, items: earlier, page: page - 1, hasMore: true, more: true },
    );
    try {
      const result = await searchSounds(text, page, controller.signal);
      if (controller.signal.aborted) return;
      // Their pages can repeat a sound; show each once.
      const seen = new Set(earlier.map((item) => item.slug));
      const fresh = result.items.filter((item) => !seen.has(item.slug) && seen.add(item.slug));
      setSearch({
        status: "ready",
        query: text,
        items: [...earlier, ...fresh],
        page,
        hasMore: result.hasMore && fresh.length > 0,
        more: false,
      });
    } catch (error) {
      if (controller.signal.aborted) return;
      const known = error instanceof UserError;
      setSearch({
        status: "error",
        message: known ? error.message : "The search didn't work. Please try again.",
        unreachable: known && (error.code === "UPSTREAM_ERROR" || error.code === "NOT_CONFIGURED"),
      });
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const text = query.trim();
    if (!text) return;
    stopPreview();
    void run(text, 1, []);
  }

  const showSearch = searchEnabled && !(search.status === "error" && search.unreachable);

  return (
    <div className="space-y-3 rounded-xl border border-line bg-surface-2/60 p-3">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-medium text-fg">Find a sound</p>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close sound search"
          className="inline-flex size-8 items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface hover:text-fg"
        >
          <X className="size-4" aria-hidden />
        </button>
      </div>

      {showSearch ? (
        <>
          <form onSubmit={submit} className="flex gap-2">
            <label htmlFor="sound-search" className="sr-only">
              Search {LIBRARY_NAME} for a sound
            </label>
            <input
              id="sound-search"
              type="search"
              value={query}
              maxLength={80}
              autoComplete="off"
              placeholder="vine boom, bruh, sad violin…"
              onChange={(event) => setQuery(event.target.value)}
              className="h-10 min-w-0 flex-1 rounded-xl border border-line bg-surface px-3 text-sm text-fg placeholder:text-muted"
            />
            <Button
              type="submit"
              size="sm"
              variant="primary"
              className="min-h-10"
              disabled={search.status === "loading" || !query.trim()}
              icon={
                search.status === "loading" ? (
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                ) : (
                  <Search className="size-4" aria-hidden />
                )
              }
            >
              Search
            </Button>
          </form>

          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
            <PoweredBy />
            <a
              href={LIBRARY_TRENDING}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-8 items-center gap-1.5 rounded-full border border-line bg-surface px-3 text-xs font-medium text-fg transition-colors hover:border-accent hover:bg-accent-soft"
            >
              <TrendingUp className="size-3.5" aria-hidden />
              Trending in India
              <ExternalLink className="size-3 text-muted" aria-hidden />
            </a>
          </div>

          <div aria-live="polite">
            {search.status === "error" ? <p className="text-xs text-danger">{search.message}</p> : null}
            {search.status === "ready" && search.items.length === 0 ? (
              <p className="text-xs text-muted">
                Nothing found for “{search.query}”. Try other words, or look on their site.
              </p>
            ) : null}
          </div>

          {search.status === "ready" && search.items.length > 0 ? (
            <>
              <ul className="max-h-72 space-y-1.5 overflow-y-auto pr-1">
                {search.items.map((item) => (
                  <li
                    key={item.slug}
                    className="flex items-center gap-2 rounded-lg border border-line bg-surface p-1.5"
                  >
                    <button
                      type="button"
                      onClick={() => togglePreview(item)}
                      aria-label={playing === item.slug ? `Stop ${item.name}` : `Play ${item.name}`}
                      className="inline-flex size-9 shrink-0 items-center justify-center rounded-full text-white shadow-sm"
                      style={{ backgroundColor: `#${item.color}` }}
                    >
                      {playing === item.slug ? (
                        <Pause className="size-4 drop-shadow" aria-hidden />
                      ) : (
                        <Play className="size-4 drop-shadow" aria-hidden />
                      )}
                    </button>
                    <a
                      href={item.pageUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={`${item.name} on ${LIBRARY_NAME}`}
                      className="min-w-0 flex-1 truncate text-sm text-fg underline-offset-2 hover:underline"
                    >
                      {item.name}
                    </a>
                    <Button
                      size="sm"
                      disabled={disabled || adding !== null}
                      onClick={() => {
                        stopPreview();
                        onUse(item);
                      }}
                      icon={
                        adding === item.slug ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null
                      }
                    >
                      Use
                    </Button>
                  </li>
                ))}
              </ul>
              {search.hasMore ? (
                <Button
                  size="sm"
                  variant="ghost"
                  className="w-full"
                  disabled={search.more}
                  onClick={() => void run(search.query, search.page + 1, search.items)}
                  icon={search.more ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
                >
                  Show more
                </Button>
              ) : null}
            </>
          ) : null}
        </>
      ) : (
        <div className="space-y-2">
          <p className="text-xs leading-5 text-muted">
            {search.status === "error"
              ? search.message
              : `Searching ${LIBRARY_NAME} from here is switched off on this site. You can still use any of its sounds:`}
          </p>
          <a
            href={LIBRARY_TRENDING}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-8 items-center gap-1.5 rounded-full border border-line bg-surface px-3 text-xs font-medium text-fg transition-colors hover:border-accent hover:bg-accent-soft"
          >
            <TrendingUp className="size-3.5" aria-hidden />
            Trending in India on {LIBRARY_NAME}
            <ExternalLink className="size-3 text-muted" aria-hidden />
          </a>
        </div>
      )}

      <ManualSteps />

      <p className="text-[11px] leading-4 text-muted">
        Sounds on {LIBRARY_NAME} are uploaded by its users. Only use ones you have the right to use.
        Other places to look:{" "}
        <a href="https://pixabay.com/sound-effects/" target="_blank" rel="noopener noreferrer" className={linkClass}>
          Pixabay
        </a>
        ,{" "}
        <a href="https://mixkit.co/free-sound-effects/" target="_blank" rel="noopener noreferrer" className={linkClass}>
          Mixkit
        </a>{" "}
        and{" "}
        <a href="https://freesound.org/" target="_blank" rel="noopener noreferrer" className={linkClass}>
          Freesound
        </a>
        . Download a file there and add it with Audio file.
      </p>
    </div>
  );
}
