# Stickify

Turn GIFs and short videos from X (Twitter), Tenor, GIPHY, any direct media link, or a local file
into WhatsApp-ready stickers: 512×512 animated WebP under 500 KB (still stickers under 100 KB).

All media processing happens in the visitor's browser. The server only resolves links.

## How it works

| Part | Where | What it does |
| --- | --- | --- |
| `app/api/resolve` | Vercel Function | Turns a pasted link into direct media URLs (FxTwitter + X syndication fallback, Tenor page tags, GIPHY ids, Open Graph for other pages). SSRF-protected. |
| `app/api/proxy` | Vercel Function | Streams a media file (max 25 MB) for hosts that block cross-origin downloads. Only a fallback: the browser tries the host directly first. |
| `lib/stickerConverter.ts` | Browser | Frames → 512×512 canvas → libwebp (WASM, worker threads) → animated WebP, with a quality search that guarantees the size limit. |
| `lib/galleryExport.ts` | Browser | MP4 video or GIF (PNG for stills) for WhatsApp's own "Create sticker" tool. |
| `lib/pack/` | Browser | Pack tray in IndexedDB, `.wastickers` and `.zip` export. |

### Changes from the original brief, and why

- **No ffmpeg.wasm.** It is a ~31 MB download and slow on phones. Frames are decoded with the
  browser's own decoders (WebCodecs, with a `<video>` fallback, plus a small GIF decoder) and
  encoded with libwebp compiled to WASM (~300 KB). Conversions take 1-7 seconds on a desktop.
- **Size guardrail is a search, not a fixed retry loop.** Sample frames are encoded to find the
  highest quality that fits; detail and then frame rate are lowered only if needed.
- **Smallest adequate X video rendition** (around 360p) instead of the highest bitrate: the
  sticker is 512px, so this downloads several times faster with no visible loss.
- **Direct download first, proxy second**, and the proxy is same-origin only (no
  `Access-Control-Allow-Origin: *`), so other sites cannot use it as a free relay.
- **The gallery file is a video or a GIF, with no 500 KB cap and no padding.** That limit applies
  to sticker files; WhatsApp re-encodes a gallery clip itself, and its sticker maker is built
  around videos. The clip is capped at 5 seconds instead (what WhatsApp's tool accepts) and is
  exported at the artwork's own shape, because WhatsApp fits it into a sticker itself.
- **`.wastickers` export** added: the format the Sticker Maker apps open as a ready-made pack.

## Getting a sticker into WhatsApp

WhatsApp does not let a website install stickers. As researched in November 2026:

1. **Sticker Maker app (best quality).** Add 3 or more stickers to the pack, download the
   `.wastickers` file on your phone, open it with Sticker Maker (Android) or Sticker Maker Studio
   (iPhone), tap Add to WhatsApp.
2. **WhatsApp's own sticker maker.** Use "Make video for phone gallery" (or the GIF), save it,
   then in WhatsApp: sticker icon → Create → pick the clip. Clips up to about 5 seconds; WhatsApp
   re-compresses. The feature has been rolling out since mid-2025 and may not be on every phone.

Sending the `.webp` in a chat (WhatsApp Web, drag and drop, share sheet) does **not** work:
WhatsApp converts it to a still photo.

## Run locally

Requires Node.js 22 or newer (developed on 24).

```bash
npm install
```

```bash
npm run dev
```

Open http://localhost:3000. Other scripts: `npm run build`, `npm run start`, `npm run lint`,
`npm run typecheck`.

If styles ever look stale in development, stop the server, delete the `.next` folder and start
again (the Turbopack dev cache occasionally misses a CSS change).

## Deploy to Vercel through GitHub

### 1. Put the code on GitHub

Create an empty repository at https://github.com/new (no README, no .gitignore), then in this
folder:

```bash
git init -b main
```

```bash
git add -A
```

```bash
git commit -m "Initial commit"
```

```bash
git remote add origin https://github.com/YOUR_USERNAME/stickify.git
```

```bash
git push -u origin main
```

On the Hobby (free) plan the repository must belong to your personal account, not an organization.

### 2. Import it into Vercel

1. Sign in at https://vercel.com with your GitHub account.
2. Open https://vercel.com/new, find the repository under **Import Git Repository**, click
   **Import**. If it is not listed, use **Adjust GitHub App Permissions** to grant access.
3. Leave everything on its defaults: Framework Preset **Next.js**, no root directory change, no
   build command override. No environment variables are required.
4. Click **Deploy**. After a minute or two you get a `your-project.vercel.app` URL.

### 3. Day-to-day workflow

- Every push to `main` creates a new **production** deployment.
- Every other branch and every pull request gets its own **preview** URL. Work on a branch, check
  the preview, then merge.
- Roll back: project page → Deployments → the ⋮ menu on an earlier deployment → **Instant
  Rollback**.
- Custom domain: project → Settings → Domains.

Optional CLI equivalent: `npm i -g vercel`, then `vercel` (preview) or `vercel --prod`.

### Configuration

| Setting | Where | Purpose |
| --- | --- | --- |
| Function timeout 30 s | `export const maxDuration = 30` in both routes, and `vercel.json` | Caps how long a resolve or proxy call may run. |
| Node.js version | `engines.node` in `package.json` (`24.x`) | Overrides the project setting on Vercel. |
| `STICKIFY_DISABLE_PROXY=1` | Vercel → Settings → Environment Variables (optional) | Turns the media proxy off. X, Tenor and GIPHY keep working, because their files download directly in the browser. |

### Things to know before going public

- **Vercel's acceptable-use policy prohibits proxying and media hot-linking.** This app keeps the
  proxy as a narrow, same-origin, media-only, 25 MB fallback, and the three main sources never use
  it. If you want zero exposure, set `STICKIFY_DISABLE_PROXY=1`.
- **Hobby is for personal, non-commercial use.** Its tightest quota for this app is Fast Origin
  Transfer (10 GB a month), which only the proxy consumes. Exceeding a quota pauses the project.
- **Add a rate limit.** The built-in limiter is per server instance only. In Vercel: Firewall →
  Configure → New Rule → Rate Limit, path starts with `/api/`, for example 60 requests per minute
  per IP. The Hobby plan includes one such rule.
- **Third-party services.** X links rely on the free FxTwitter API (with X's embed endpoint as a
  fallback), and Tenor links rely on reading Tenor's public pages. Either can change without
  notice; the code for each lives in `lib/server/resolvers/`.

## Tested

Checked in Chromium on desktop, against both the development server and the production build
(`npm run build` + `npm run start`): X video and GIF, Tenor GIF and transparent sticker, GIPHY GIF
and transparent sticker, local PNG and JPEG, captions, crop and fit, 10-second clips, cancel, the
pack tray and both pack formats, the gallery video, GIF and PNG, and all error messages. Layout
was reviewed at phone, tablet and desktop widths in the light and dark themes.

- The GIF decoder matches a reference decoder pixel for pixel on five real GIFs.
- Stickers were validated structurally and with the browser's native WebP decoder, and checked
  against WhatsApp's published limits (512×512, at most 500 KB and 10 seconds, frames of at least
  8 ms).
- The server routes were probed for SSRF: private and link-local addresses, alternative IP
  encodings, DNS names that resolve to private addresses, and redirects to them are all refused.

Not yet tested: Safari and iPhone, real phones in general, importing the `.wastickers` file into
the Sticker Maker apps, WhatsApp itself, and installing the site to a home screen (including
sharing a post into it from Android).
