"use client";

import { Loader2, Search, X } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { UserError } from "@/lib/client/api";
import {
  GIF_PROVIDER,
  GIF_PROVIDER_HOME,
  GIF_QUERY_MAX_LENGTH,
  searchGifs,
  type GifKind,
  type GifResult,
} from "@/lib/client/gifs";
import { Button, Segmented, cx } from "./ui";

interface GifSearchProps {
  /** True while a file is being loaded or a sticker is being made: nothing can be picked. */
  busy: boolean;
  onPick: (gif: GifResult) => void;
  onClose: () => void;
}

type SearchState =
  | { status: "idle" }
  | { status: "loading"; query: string }
  | {
      status: "ready";
      query: string;
      kind: GifKind;
      items: GifResult[];
      nextOffset: number | null;
      /** True while the next page is being fetched. */
      more: boolean;
    }
  | { status: "error"; message: string };

/** Starting points for people who don't know what to type. */
const IDEAS = ["happy", "thank you", "lol", "good morning", "facepalm", "dance", "cat", "love"];

/** GIPHY's terms ask for this wherever its results are shown. */
function PoweredBy() {
  return (
    <a
      href={GIF_PROVIDER_HOME}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-1.5 text-xs text-muted hover:text-fg"
    >
      {/* Their logo, served by them. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="https://giphy.com/static/img/favicon.png"
        alt=""
        width={16}
        height={16}
        loading="lazy"
        referrerPolicy="no-referrer"
        className="size-4 rounded-sm"
      />
      Powered by {GIF_PROVIDER}
    </a>
  );
}

/**
 * Search GIPHY and open one of its GIFs or stickers in the editor. The search
 * goes from the browser straight to GIPHY; results are shown on their own and
 * nothing is stored.
 */
export function GifSearch({ busy, onPick, onClose }: GifSearchProps) {
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<GifKind>("gifs");
  const [search, setSearch] = useState<SearchState>({ status: "idle" });
  const [picked, setPicked] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);

  // Drop a pending search when the panel closes.
  useEffect(() => () => request.current?.abort(), []);

  async function run(text: string, of: GifKind, offset: number, earlier: GifResult[]) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setSearch(
      offset === 0
        ? { status: "loading", query: text }
        : { status: "ready", query: text, kind: of, items: earlier, nextOffset: offset, more: true },
    );
    try {
      const page = await searchGifs(text, of, offset, controller.signal);
      if (controller.signal.aborted) return;
      // Pages can overlap when new GIFs arrive between two requests; show each once.
      const seen = new Set(earlier.map((item) => item.id));
      const fresh = page.items.filter((item) => !seen.has(item.id) && seen.add(item.id));
      setSearch({
        status: "ready",
        query: text,
        kind: of,
        items: [...earlier, ...fresh],
        nextOffset: fresh.length > 0 ? page.nextOffset : null,
        more: false,
      });
    } catch (error) {
      if (controller.signal.aborted) return;
      setSearch({
        status: "error",
        message: error instanceof UserError ? error.message : "The search didn't work. Please try again.",
      });
    }
  }

  function start(text: string, of: GifKind) {
    const trimmed = text.trim();
    if (!trimmed) return;
    setPicked(null);
    void run(trimmed, of, 0, []);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    start(query, kind);
  }

  function changeKind(next: GifKind) {
    setKind(next);
    // Show the same search again, as the other kind.
    if (search.status === "ready" || search.status === "loading") start(search.query, next);
  }

  const loading = search.status === "loading";

  return (
    <section
      aria-label="GIF search"
      className="space-y-3 rounded-xl border border-line bg-surface-2/60 p-3"
    >
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-medium text-fg">Find a GIF</p>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close GIF search"
          className="inline-flex size-8 items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface hover:text-fg"
        >
          <X className="size-4" aria-hidden />
        </button>
      </div>

      <form onSubmit={submit} className="flex gap-2">
        <label htmlFor="gif-search" className="sr-only">
          Search {GIF_PROVIDER} for a GIF
        </label>
        <input
          id="gif-search"
          type="search"
          value={query}
          maxLength={GIF_QUERY_MAX_LENGTH}
          autoComplete="off"
          autoFocus
          placeholder="happy dance, facepalm, good morning…"
          onChange={(event) => setQuery(event.target.value)}
          className="h-10 min-w-0 flex-1 rounded-xl border border-line bg-surface px-3 text-sm text-fg placeholder:text-muted"
        />
        <Button
          type="submit"
          size="sm"
          variant="primary"
          className="min-h-10"
          disabled={loading || !query.trim()}
          icon={
            loading ? (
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
        <div className="w-full sm:w-64">
          <Segmented<GifKind>
            label="What to search for"
            value={kind}
            onChange={changeKind}
            options={[
              { value: "gifs", label: "GIFs", title: "Clips with a background" },
              { value: "stickers", label: "Stickers", title: "Cut-outs with a transparent background" },
            ]}
          />
        </div>
        <PoweredBy />
      </div>

      {search.status === "idle" ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted">Ideas:</span>
          {IDEAS.map((idea) => (
            <button
              key={idea}
              type="button"
              onClick={() => {
                setQuery(idea);
                start(idea, kind);
              }}
              className="rounded-full border border-line bg-surface px-3 py-1.5 text-xs font-medium text-fg transition-colors hover:border-accent hover:bg-accent-soft"
            >
              {idea}
            </button>
          ))}
        </div>
      ) : null}

      <div aria-live="polite">
        {search.status === "error" ? <p className="text-xs text-danger">{search.message}</p> : null}
        {search.status === "ready" && search.items.length === 0 ? (
          <p className="text-xs text-muted">
            Nothing found for “{search.query}”. Try other words
            {search.kind === "stickers" ? ", or look under GIFs." : "."}
          </p>
        ) : null}
      </div>

      {search.status === "ready" && search.items.length > 0 ? (
        <>
          <ul className="grid max-h-96 grid-cols-3 gap-2 overflow-y-auto pr-1 sm:grid-cols-4">
            {search.items.map((item) => {
              const opening = busy && picked === item.id;
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setPicked(item.id);
                      onPick(item);
                    }}
                    aria-label={`Use ${item.title}`}
                    title={item.title}
                    className={cx(
                      "relative block aspect-square w-full overflow-hidden rounded-lg border bg-surface transition-colors",
                      "hover:border-accent disabled:cursor-not-allowed",
                      picked === item.id ? "border-accent ring-2 ring-accent/40" : "border-line",
                    )}
                  >
                    {/* Shown straight from GIPHY, as their terms ask. */}
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={item.preview.url}
                      alt=""
                      width={item.preview.width}
                      height={item.preview.height}
                      loading="lazy"
                      decoding="async"
                      referrerPolicy="no-referrer"
                      className={cx(
                        "size-full",
                        search.kind === "stickers" ? "object-contain p-1.5" : "object-cover",
                        busy && !opening && "opacity-60",
                      )}
                    />
                    {opening ? (
                      <span className="absolute inset-0 flex items-center justify-center bg-black/45 text-white">
                        <Loader2 className="size-6 animate-spin" aria-hidden />
                      </span>
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ul>
          {search.nextOffset !== null ? (
            <Button
              size="sm"
              variant="ghost"
              className="w-full"
              disabled={search.more}
              onClick={() => void run(search.query, search.kind, search.nextOffset ?? 0, search.items)}
              icon={search.more ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
            >
              Show more
            </Button>
          ) : null}
        </>
      ) : null}

      <p className="text-[11px] leading-4 text-muted">
        GIFs on {GIF_PROVIDER} are uploaded by its users and partners. Only make stickers from ones you
        have the right to use.
      </p>
    </section>
  );
}
