import { describe, expect, it } from "vitest";
import { gifSearchError, parseGifPage } from "./gifs";

/** One item, in the shape GIPHY's search endpoint documents. */
function giphyItem(id: string, patch: Record<string, unknown> = {}) {
  const media = `https://media1.giphy.com/media/v1.token/${id}`;
  return {
    type: "gif",
    id,
    url: `https://giphy.com/gifs/happy-dance-${id}`,
    title: "Happy Dance GIF",
    rating: "g",
    images: {
      original: {
        url: `${media}/giphy.gif?cid=1&rid=giphy.gif`,
        width: "480",
        height: "270",
        size: "1830421",
        mp4: `${media}/giphy.mp4?cid=1&rid=giphy.mp4`,
        mp4_size: "184210",
        webp: `${media}/giphy.webp?cid=1&rid=giphy.webp`,
      },
      fixed_width: {
        url: `${media}/200w.gif?cid=1&rid=200w.gif`,
        width: "200",
        height: "113",
        webp: `${media}/200w.webp?cid=1&rid=200w.webp`,
      },
    },
    ...patch,
  };
}

function response(items: unknown[], pagination = { total_count: 240, count: items.length, offset: 0 }) {
  return { data: items, pagination, meta: { status: 200, msg: "OK" } };
}

describe("parseGifPage", () => {
  it("opens a GIF as its small MP4 and previews it as WebP", () => {
    const { items } = parseGifPage(response([giphyItem("abc123")]), "gifs");
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      id: "abc123",
      title: "Happy Dance GIF",
      pageUrl: "https://giphy.com/gifs/happy-dance-abc123",
      preview: { width: 200, height: 113 },
      media: { kind: "video", mime: "video/mp4", width: 480, height: 270, size: 184210 },
    });
    expect(items[0].media.url).toContain("/giphy.mp4");
    expect(items[0].preview.url).toContain("/200w.webp");
  });

  it("opens a sticker as a GIF, which keeps its transparent background", () => {
    const { items } = parseGifPage(response([giphyItem("abc123")]), "stickers");
    expect(items[0].media).toMatchObject({ kind: "gif", mime: "image/gif", size: 1830421 });
    expect(items[0].media.url).toContain("/giphy.gif");
  });

  it("falls back to the GIF when there is no MP4 or WebP", () => {
    const item = giphyItem("abc123");
    delete (item.images.original as Record<string, unknown>).mp4;
    delete (item.images.fixed_width as Record<string, unknown>).webp;
    const { items } = parseGifPage(response([item]), "gifs");
    expect(items[0].media.kind).toBe("gif");
    expect(items[0].preview.url).toContain("/200w.gif");
  });

  it("names untitled results and builds a page link when one is missing", () => {
    const { items } = parseGifPage(response([giphyItem("abc123", { title: " ", url: undefined })]), "stickers");
    expect(items[0].title).toBe("GIPHY sticker");
    expect(items[0].pageUrl).toBe("https://giphy.com/stickers/abc123");
  });

  it("skips anything that doesn't point at GIPHY over HTTPS", () => {
    const elsewhere = giphyItem("evil1");
    elsewhere.images.original.url = "https://giphy.com.example.org/x.gif";
    elsewhere.images.original.mp4 = "https://example.org/x.mp4";
    const insecure = giphyItem("evil2");
    insecure.images.fixed_width.url = "http://media.giphy.com/200w.gif";
    insecure.images.fixed_width.webp = "javascript:alert(1)";
    const { items } = parseGifPage(
      response([elsewhere, insecure, null, "text", { id: "noimages" }, giphyItem("good1")]),
      "gifs",
    );
    expect(items.map((item) => item.id)).toEqual(["good1"]);
  });

  it("knows where the next page starts, and when there isn't one", () => {
    const items = [giphyItem("a1"), giphyItem("a2")];
    expect(parseGifPage(response(items, { total_count: 50, count: 2, offset: 24 }), "gifs").nextOffset).toBe(26);
    expect(parseGifPage(response(items, { total_count: 26, count: 2, offset: 24 }), "gifs").nextOffset).toBeNull();
    expect(parseGifPage(response([], { total_count: 0, count: 0, offset: 0 }), "gifs").nextOffset).toBeNull();
  });

  it("survives an answer that isn't what it should be", () => {
    for (const payload of [null, "nope", 42, [], { data: "x" }, { data: [], pagination: "x" }]) {
      expect(parseGifPage(payload, "gifs")).toEqual({ items: [], nextOffset: null });
    }
  });
});

describe("gifSearchError", () => {
  it("tells a refused key, a used-up limit and an outage apart", () => {
    expect(gifSearchError(401).code).toBe("NOT_CONFIGURED");
    expect(gifSearchError(403).code).toBe("NOT_CONFIGURED");
    expect(gifSearchError(429).code).toBe("RATE_LIMITED");
    expect(gifSearchError(414).code).toBe("BAD_REQUEST");
    expect(gifSearchError(503).code).toBe("UPSTREAM_ERROR");
  });
});
