/**
 * Just enough HTML parsing to read <meta> tags from a page's <head>.
 * Regex-based on purpose: no DOM library is needed for well-formed meta tags,
 * and it keeps the serverless bundle tiny.
 */

export interface MetaTag {
  /** Lower-cased `property`, `name` or `itemprop` value. */
  key: string;
  content: string;
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity: string) => {
    const lower = entity.toLowerCase();
    if (lower.startsWith("#x")) {
      const code = parseInt(lower.slice(2), 16);
      return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    if (lower.startsWith("#")) {
      const code = parseInt(lower.slice(1), 10);
      return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    return NAMED_ENTITIES[lower] ?? match;
  });
}

function attribute(tag: string, name: string): string | null {
  const pattern = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i");
  const match = pattern.exec(tag);
  if (!match) return null;
  return decodeEntities(match[1] ?? match[2] ?? match[3] ?? "");
}

/** All <meta> tags that carry both a key and content, in document order. */
export function parseMetaTags(html: string): MetaTag[] {
  const tags: MetaTag[] = [];
  const pattern = /<meta\b[^>]*>/gi;
  for (let match = pattern.exec(html); match; match = pattern.exec(html)) {
    const tag = match[0];
    const key = attribute(tag, "property") ?? attribute(tag, "name") ?? attribute(tag, "itemprop");
    const content = attribute(tag, "content");
    if (key && content) tags.push({ key: key.trim().toLowerCase(), content: content.trim() });
  }
  return tags;
}

/** Target of a `<meta http-equiv="refresh" content="0;url=...">`, if present. */
export function parseMetaRefresh(html: string): string | null {
  const pattern = /<meta\b[^>]*>/gi;
  for (let match = pattern.exec(html); match; match = pattern.exec(html)) {
    const tag = match[0];
    if ((attribute(tag, "http-equiv") ?? "").toLowerCase() !== "refresh") continue;
    const content = attribute(tag, "content") ?? "";
    const url = /url\s*=\s*['"]?([^'"]+)['"]?/i.exec(content);
    if (url) return url[1].trim();
  }
  return null;
}

export interface OpenGraphMedia {
  url: string;
  type?: string;
  width?: number;
  height?: number;
}

export interface OpenGraph {
  title?: string;
  videos: OpenGraphMedia[];
  images: OpenGraphMedia[];
}

function positiveInt(value: string): number | undefined {
  const number = parseInt(value, 10);
  return Number.isFinite(number) && number > 0 ? number : undefined;
}

/**
 * Collect Open Graph / Twitter Card media. Structured properties
 * (og:video:type, :width, :height) attach to the media entry they follow.
 */
export function parseOpenGraph(html: string): OpenGraph {
  const result: OpenGraph = { videos: [], images: [] };

  const collect = (prefix: "og:video" | "og:image", list: OpenGraphMedia[], tag: MetaTag) => {
    const { key, content } = tag;
    if (key === prefix || key === `${prefix}:url`) {
      list.push({ url: content });
    } else if (key === `${prefix}:secure_url`) {
      const current = list[list.length - 1];
      const sameResource =
        current !== undefined &&
        current.url.replace(/^https?:/, "") === content.replace(/^https?:/, "");
      // Upgrade the entry it describes; otherwise it stands on its own.
      if (current && (sameResource || (!current.type && current.width === undefined))) {
        current.url = content;
      } else {
        list.push({ url: content });
      }
    } else {
      const current = list[list.length - 1];
      if (!current) return;
      if (key === `${prefix}:type`) current.type = content.toLowerCase();
      else if (key === `${prefix}:width`) current.width = positiveInt(content);
      else if (key === `${prefix}:height`) current.height = positiveInt(content);
    }
  };

  let playerStream: OpenGraphMedia | null = null;

  for (const tag of parseMetaTags(html)) {
    if (tag.key === "og:title" || (tag.key === "twitter:title" && !result.title)) {
      result.title = tag.content;
    } else if (tag.key.startsWith("og:video")) {
      collect("og:video", result.videos, tag);
    } else if (tag.key.startsWith("og:image")) {
      collect("og:image", result.images, tag);
    } else if (tag.key === "twitter:player:stream") {
      playerStream = { url: tag.content };
    } else if (tag.key === "twitter:player:stream:content_type" && playerStream) {
      playerStream.type = tag.content.toLowerCase();
    } else if (tag.key === "twitter:image" || tag.key === "twitter:image:src") {
      if (result.images.length === 0) result.images.push({ url: tag.content });
    }
  }

  if (playerStream) result.videos.push(playerStream);

  const unique = (list: OpenGraphMedia[]) => {
    const seen = new Set<string>();
    return list.filter((entry) => (seen.has(entry.url) ? false : (seen.add(entry.url), true)));
  };
  result.videos = unique(result.videos);
  result.images = unique(result.images);
  return result;
}
