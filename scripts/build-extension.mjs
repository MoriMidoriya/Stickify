// Packs the extension/ folder into public/stickify-companion.zip, the file the site offers for
// download. Runs before `next dev` and `next build` (see package.json).
//
// The extension only wakes up on the sites listed in its manifest. Whatever address this
// deployment has is added to that list, so a copy of Stickify on another domain hands out an
// extension that works with it.

import { readFileSync, readdirSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { zipSync } from "fflate";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const source = join(root, "extension");
const target = join(root, "public", "stickify-companion.zip");

/** "https://example.com/anything" or "example.com" -> "https://example.com/*" */
function matchPattern(address) {
  if (!address) return null;
  try {
    const url = new URL(address.includes("://") ? address : `https://${address}`);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return `${url.protocol}//${url.hostname}/*`;
  } catch {
    return null;
  }
}

const manifest = JSON.parse(readFileSync(join(source, "manifest.json"), "utf8"));
const site = manifest.content_scripts[0];
// This deployment's own address goes first: the toolbar button opens the first one.
const own = [process.env.NEXT_PUBLIC_SITE_URL, process.env.VERCEL_PROJECT_PRODUCTION_URL]
  .map(matchPattern)
  .filter(Boolean);
// The localhost entries are for development; a copy built on Vercel is for visitors, so drop them there.
const listed = process.env.VERCEL ? site.matches.filter((match) => match.startsWith("https://")) : site.matches;
site.matches = [...new Set([...own, ...listed])];

const files = {};
for (const name of readdirSync(source).sort()) {
  if (name === "README.md" || name.startsWith(".")) continue;
  files[name] =
    name === "manifest.json"
      ? new TextEncoder().encode(`${JSON.stringify(manifest, null, 2)}\n`)
      : new Uint8Array(readFileSync(join(source, name)));
}

mkdirSync(dirname(target), { recursive: true });
writeFileSync(target, zipSync(files, { level: 9 }));
console.log(`Stickify Companion ${manifest.version} -> public/stickify-companion.zip (${site.matches.join(", ")})`);
