# Stickify

Turn GIFs and short videos from X (Twitter), Tenor, GIPHY, any direct media link, or a local file
into WhatsApp-ready stickers: 512×512 animated WebP under 500 KB (still stickers under 100 KB).

Stickers can carry sound: the video's own audio, a voice recording, an audio file or a sound found
on Myinstants, trimmed and mixed in the editor. A sound sticker is sent from WhatsApp Web with the
small Stickify Companion browser extension in [`extension/`](extension/README.md), because a
website cannot send WhatsApp messages.

With a free GIPHY key, GIFs and transparent stickers can be searched for inside the app (see
[GIF search](#gif-search)).

Photos, GIFs and videos can be zoomed and moved inside the sticker, and captions can be resized,
recoloured and moved (see [Framing and captions](#framing-and-captions)).

All media processing happens in the visitor's browser. The server only resolves links and relays
the sound files a visitor picks.

## How it works

| Part | Where | What it does |
| --- | --- | --- |
| `app/api/resolve` | Vercel Function | Turns a pasted link into direct media URLs (FxTwitter + X syndication fallback, Tenor page tags, GIPHY ids, Open Graph for other pages). SSRF-protected. |
| `app/api/proxy` | Vercel Function | Streams a media file (max 25 MB) for hosts that block cross-origin downloads. Only a fallback: the browser tries the host directly first. |
| `lib/stickerConverter.ts` | Browser | Frames → 512×512 canvas → libwebp (WASM, worker threads) → animated WebP, with a quality search that guarantees the size limit. A clip too long or busy to fit is [shrunk rather than refused](#clips-that-dont-fit). |
| `lib/galleryExport.ts` | Browser | MP4 video or GIF (PNG for stills) for WhatsApp's own "Create sticker" tool. With sound, the MP4 gets an AAC track and is checked for one video and one audio track before it is offered. |
| `lib/sound/` | Browser | Decodes the part of a sound that is used, mixes the layers (trim, start offset, volume, fades, loudness) at 48 kHz, and encodes AAC (`.m4a`, WAV as a fallback). Also the microphone recorder and the editor's sound preview. |
| `lib/sticker/soundSticker.ts`, `lib/sticker/metadata.ts` | Browser | The sound sticker as WhatsApp sends it: the sound as mono Ogg Opus, and the animated WebP with the sound's SHA-256 written into its metadata. |
| `extension/` | Browser extension | Stickify Companion: takes that pair from the page and sends it from WhatsApp Web when the visitor presses Send. `scripts/build-extension.mjs` zips it to `public/stickify-companion.zip`. |
| `lib/project/` | Browser | The editable sticker: picture settings, sound layers and added sounds, saved in IndexedDB with the source file so a sticker can be reopened. |
| `app/api/sounds/search` | Vercel Function | Searches the official Myinstants API and returns names, links and MP3 URLs. Stores nothing. |
| `app/api/sounds/file` | Vercel Function | Relays one Myinstants MP3 (max 3 MB) to the browser, which cannot fetch it cross-origin. Accepts only `https://www.myinstants.com/media/sounds/*.mp3`. |
| `lib/client/gifs.ts`, `components/GifSearch.tsx` | Browser | The built-in GIF search. The browser asks GIPHY's API directly; no route of this app is involved. Hidden unless `NEXT_PUBLIC_GIPHY_API_KEY` is set. |
| `lib/pack/` | Browser | Pack tray in IndexedDB, `.wastickers` and `.zip` export. |

### Sound stickers

In WhatsApp a sound sticker is not a file format. It is an ordinary sticker message with a second,
separately encrypted file attached when it is sent: the sound (`stickerAudio`). The two are tied
together by the sound's SHA-256, stored in the sticker's WebP metadata as `sound-sha256`. So the
sound has to be attached by whatever sends the message, and there are two ways to get that:

**1. From WhatsApp Web, with the Stickify Companion extension (works for every account).**

- The site builds the pair in the browser: the mix as mono Ogg Opus (48 kbit/s, stepping down for
  long sounds), and the sticker as an animated WebP with `sound-sha256` in its metadata. A still
  sticker becomes a two-frame animation, since WhatsApp sends sound stickers as animated ones.
- **Open in WhatsApp Web** hands the pair to the extension, which opens WhatsApp Web and shows a
  card there. **Send to this chat** or **Send to myself** uploads the sound and sends the sticker
  with WhatsApp Web's own code. Nothing is sent without that click.
- WhatsApp ships this feature switched off for most accounts (the settings
  `sound_stickers_creation_enabled`, `…_consumption_enabled` and `…_audio_playing_enabled`). The
  extension switches them on in that one tab; nothing changes on the account.
- Once the sticker is in a chat, it can be added to Favorites on the phone and sent from there.
- It needs a computer with Chrome, Edge or Brave. The extension is loaded by hand (it is not in
  the Chrome Web Store): see [`extension/README.md`](extension/README.md). The site serves it at
  `/stickify-companion.zip`, built from `extension/` before every `npm run dev` and
  `npm run build`, with the deployment's own address added to the sites it talks to.
- **It is unofficial.** It relies on parts of WhatsApp Web that are not offered to other software,
  so a WhatsApp update can break it, and WhatsApp's terms don't allow unofficial tools. It sends
  one sticker per click and never on its own, but anyone using it does so at their own risk.
- Limits (WhatsApp's own): sticker and sound under 1 MB each, sound at most 30 seconds, no
  channels, status updates or bot chats.

**Why not on Vercel alone?** The send has to come from a signed-in WhatsApp client. A server could
only do that by holding a visitor's whole WhatsApp session (an unofficial "linked device"), which
is far riskier for the account, needs a permanent connection that Vercel functions don't offer,
and would put every visitor's WhatsApp in the server's hands. WhatsApp's official Business API
cannot send sound stickers at all.

**2. With WhatsApp's own sticker maker, where it offers sound.**

- **Make clip with sound** produces an H.264 + AAC MP4. In WhatsApp: sticker icon → Create → pick
  the clip → audio button → keep the original audio. **Download sound only** gives the same mix as
  an `.m4a`, for phones where WhatsApp asks to import an audio file instead.
- This only works on accounts where WhatsApp shows the audio button. Without it the result is a
  silent sticker.
- WhatsApp uses about 5 seconds, so clips are capped there. A still image with sound becomes a
  clip as long as its sound (at most 10 seconds).

Either way, the sticker file itself (`.webp`), `.wastickers` packs and the pack `.zip` stickers
are **silent**: no sticker app can add the sound. A pack sticker remembers its sound; the pack
`.zip` includes it as `NN.m4a` next to `NN.webp`.

Sounds come from four places: the video's own audio track, the microphone (asked for only when
Record is tapped; `Permissions-Policy` allows `microphone=(self)`), an audio file (MP3, M4A, WAV,
OGG, FLAC and others the browser can decode, up to 60 MB), or the Myinstants search.

**The video's own sound** starts out tied to the picture: the part of the video that is shown is
the part that is heard, and moving the picture trim moves the sound with it. It has the same
controls as an added sound, though. Volume and fades leave it tied to the picture. Changing
**Part of the video's sound to use** or **Starts at** cuts it loose ("Set by hand"): any stretch of
the video's audio can then play, starting anywhere in the sticker, and it stays put when the
picture trim moves. It can't outlast the sticker. **Match the picture again** ties it back. In the
saved settings this is the layer's `custom` flag; stickers saved before it existed open as they
were.

**The sound panel.** Each sound is a card with its name, an on/off switch and one line that sums
up its settings ("0:02.0 to 0:05.0 · starts at 1.0s · fades out"). **Adjust** unfolds its
controls; the video's own sound starts folded, a sound that was just added starts open. With two
sounds, the headphones button on a card plays that one **on its own** in the preview. That only
changes what is heard while editing: the sticker is always made from both. While the preview
plays, a line runs over each waveform at the moment that is being heard.

**Trimming.** The handles set the start and the end. Dragging the stretch between them slides the
whole selection without changing its length (the picture trim works the same way). Fades are
remembered at the length they were given: when a selection is shorter than its fades they are
played shorter, in proportion, and they are back in full once it is longer again.

**Myinstants.** The search uses their [official API](https://www.myinstants.com/api/v1/).
Its terms are followed: results are labelled "Powered by Myinstants" with their logo, every sound
links to its page, nothing is stored or indexed on the server, and results are not mixed with
another provider's. A pasted `myinstants.com/…/instant/…` link adds that sound directly. The panel
always shows the manual route too (open the site, download the MP3, add it with Audio file), plus
links to Pixabay, Mixkit and Freesound. Sounds there are user uploads: the visitor is responsible
for having the right to use one. If the API stops answering (it may rate-limit or block cloud
hosts), the search hides itself and the manual route remains.

### GIF search

**Search for a GIF** in the source box searches [GIPHY](https://giphy.com/) for GIFs or for
stickers (cut-outs with a transparent background), and opens the one that is picked in the editor.

- **Provider.** GIPHY only. Google closed the Tenor API on June 30, 2026 (no new keys since
  January 2026), so Tenor can no longer be searched by any app. Pasted Tenor links still work,
  because those are read from Tenor's public pages.
- **How it runs.** GIPHY asks for searches to be made from the visitor's device, so the browser
  calls `api.giphy.com` itself and downloads the picked file from GIPHY's CDN. No Vercel function
  runs for a search or a pick, which makes it free to host. A GIF is opened as its small MP4; a
  sticker as its GIF, which keeps the transparency.
- **The key.** Create an app at [developers.giphy.com](https://developers.giphy.com/dashboard/)
  (pick **API** if it asks between API and SDK) and copy its key into `NEXT_PUBLIC_GIPHY_API_KEY` on Vercel, then
  redeploy: the value is built into the page. That is intended. GIPHY keys are meant to be shipped
  inside apps and web pages, and it is why the variable is a `NEXT_PUBLIC_` one. Don't reuse a key
  you need to keep private. Without a key the search button isn't shown.
- **Limits.** A new key is a free beta key: 100 searches an hour for the whole site, at most 50
  results per request. The app asks for 24 at a time, remembers the pages it has already fetched
  during a visit, and shows no trending list, so one search is one request. When the limit is hit,
  the panel says so and pasting links keeps working. For more, apply for a production key in
  GIPHY's dashboard (they review the app, and their pricing for it is on request).
- **Terms followed.** "Powered by GIPHY" with their logo is shown wherever results are; previews
  come straight from GIPHY; only content rated up to PG-13 is requested; the words are sent
  exactly as typed; nothing is stored. GIFs on GIPHY are uploads by its users and partners: the
  visitor is responsible for having the right to use one.

### Framing and captions

**Fit with padding** shows the whole picture inside WhatsApp's 16-pixel margin; **Crop to square**
fills the sticker. Both are starting points for the same two controls, which work on photos, GIFs
and videos alike:

- **Zoom**, from 40% to 400%. Above 100% it cuts into the picture; below, the picture gets smaller
  on the sticker, with transparent space around it.
- **Position.** Drag the preview, or focus it and use the arrow keys (Shift for bigger steps). A
  picture larger than the sticker can be moved until its edge reaches the sticker's edge, so it
  never leaves a gap; a smaller one can be moved until it touches the edge, so it is never cut.
  On a touch screen, a swipe up or down over the preview still scrolls the page unless part of
  the picture is cut off above or below, which is when that swipe is needed to choose the part.

**Reset zoom and position** undoes both, and so does switching between fit and crop. A new file
starts in the middle at 100%. The preview and the encoder draw through the same code
(`lib/sticker/render.ts`), and at 100% in the middle the result is exactly what earlier versions
made.

Once there is a caption, its **size** (50% to 160% of the automatic size), **colour** (seven
presets or any colour; the outline turns white under dark text) and **position** (each line can
be moved from its edge towards the middle) can be set. Captions stay inside the picture, or use
the whole sticker when the picture has been made smaller.

The files for WhatsApp's own sticker maker (video, GIF, PNG) follow the framing: they show the
part of the picture that was chosen. They hold the picture only, never the empty space around it,
so a picture that was only made smaller on the sticker is saved at its full size. With a caption
around a smaller picture, the whole sticker is saved instead.

These are saved with the sticker (`zoom`, `offsetX`, `offsetY`, `captionScale`, `captionColor`,
`topTextShift`, `bottomTextShift` in its picture settings). Stickers saved before they existed
open as they were.

### Clips that don't fit

An animated sticker may be 500 KB at most, and a long or busy clip doesn't fit that at a good
quality. Such a clip is shrunk instead of refused. The converter (`lib/stickerConverter.ts`, with
the rules in `lib/sticker/shrink.ts`) gives things up in this order and stops as soon as the
sticker fits:

1. **The usual way.** The chosen frame rate, then the lower ones the editor offers (12 and
   10 fps), sharp at quality 50 to 90 or slightly softened at 40 to 80. Most stickers end here.
2. **Compressed harder**, at 10 fps: still sharp, down to quality 5.
3. **Fewer frames**: 8, then 6, 5 and 4 frames a second, each at the best quality from 5 up that
   fits. A few sample frames tell beforehand which frame rate can fit, so the clip is normally
   read only one more time.
4. **Below quality 5**, at 4 frames a second only.

The quality is found from a sample of the frames. When the whole clip turns out bigger than its
sample suggested, the sticker can end up a few points under those bounds: at most 6 in step 1
and 2 in steps 2 and 3.

The finished sticker says what was given up, and that trimming the clip shorter or zooming the
picture out gives a sharper, smoother one. A clip is refused only if it is still too big at
4 frames a second and quality 0. In testing that took ten seconds of pure noise filling the
sticker, which fits once it is trimmed to 2 seconds or zoomed out to 40%. A still picture has
100 KB; even pure noise fits that, at quality 19.

The picture is not made lower in resolution. A sticker has to be 512×512, so that would mean
drawing the picture smaller and scaling it back up, which was measured against the steps above
(VMAF against the source frames, at equal file sizes) and looked worse: for ten seconds of Big
Buck Bunny at 5 fps, 51 at full detail and quality 5, 46 at two thirds of the resolution and 41
at half. Blurring the picture strongly before compressing it, which earlier versions did for
long clips, scored 36, so that step is gone (the slight softening in step 1 is still there).
What does make a picture cheaper is covering less of the sticker, which is what zooming out
does; that changes the sticker's look, so it is left to the person making it.

All of this runs in the visitor's browser like the rest of the conversion, so it costs nothing
on the server.

### Saved stickers

Each sticker made is kept on the device (IndexedDB database `stickify-projects`) with its source
file, its added sound and every setting, and listed under **Recent stickers**. Tapping one reopens
the editor exactly as it was left; a sticker in the pack gets an **Edit** button and an **Update
in pack** action. The 20 most recent are kept (stickers in the pack are never dropped), source
files above 30 MB are not stored (the editor asks for the file again), and the oldest are removed
first if the browser runs out of space. Nothing is uploaded; clearing site data removes them.

### Changes from the original brief, and why

- **No ffmpeg.wasm.** It is a ~31 MB download and slow on phones. Frames are decoded with the
  browser's own decoders (WebCodecs, with a `<video>` fallback, plus a small GIF decoder) and
  encoded with libwebp compiled to WASM (~300 KB). Conversions take 1-7 seconds on a desktop.
- **Size guardrail is a search, not a fixed retry loop.** Sample frames are encoded to find the
  highest quality that fits, and the whole clip is then encoded once. Frame rate and quality are
  lowered only if needed, and far enough that a clip is [not refused](#clips-that-dont-fit).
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

3. **As a sound sticker.** On a computer, install the Stickify Companion extension, add a sound
   in the editor, press "Open in WhatsApp Web" and send it from the card that appears there. See
   [Sound stickers](#sound-stickers). On accounts where WhatsApp's sticker maker shows an audio
   button, "Make clip with sound" works too: sticker icon → Create → pick the clip → audio button
   → keep the original audio.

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
`npm run typecheck`, `npm test` (unit tests for the sound, sticker metadata and project code), and
`npm run extension` (rebuilds `public/stickify-companion.zip`; `dev` and `build` run it first).

To try sound stickers locally, load the `extension/` folder itself in `chrome://extensions`
(Developer mode → Load unpacked). It already talks to `http://localhost`.

The microphone only works on `https://` pages and on `localhost`.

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
| `STICKIFY_DISABLE_SOUND_LIBRARY=1` | Same place (optional) | Turns the Myinstants search and both `/api/sounds` routes off. The panel then shows only the manual route. Redeploy after changing it. |
| `NEXT_PUBLIC_GIPHY_API_KEY` | Same place (optional) | Switches on the built-in GIF search. A free key from developers.giphy.com. It is visible to visitors by design, see [GIF search](#gif-search). Redeploy after changing it. |
| `TELEGRAM_BOT_TOKEN` | Same place (optional) | Switches on importing Telegram sticker sets. Without it the app never mentions Telegram links. |
| `WHATSAPP_*`, `NEXT_PUBLIC_WHATSAPP_NUMBER` | Same place (optional) | An unfinished experiment that sends stickers through a WhatsApp Business number. Leave unset: the button stays hidden and nothing else depends on it. Sound stickers do not use it. |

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
  notice; the code for each lives in `lib/server/resolvers/`. The sound search relies on the
  Myinstants API (`lib/server/myinstants.ts`), which is free, has no key and may refuse requests
  from cloud hosts. The GIF search relies on GIPHY's API with a free beta key (100 searches an
  hour, shared by all visitors); going public with real traffic needs their production key.
- **The sound relay counts as proxying too.** `/api/sounds/file` passes MP3s of at most 3 MB from
  one fixed host, only when a visitor taps Use. Set `STICKIFY_DISABLE_SOUND_LIBRARY=1` to remove
  it; recording, audio files and the video's own sound are unaffected.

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

Sound stickers were checked in Chromium on desktop against the production build:

- An X video with its own sound: the clip with sound is H.264 + AAC, 3.2 seconds, plays with
  audio, and passes the app's one-video-one-audio-track check. The sound-only `.m4a` plays too.
- A Myinstants search, adding a result on top of the video's sound, and re-creating the sticker
  (a sound-only change reuses the picture, so it takes a fraction of a second).
- A still PNG with a WAV file as its sound: a 1.5-second clip with both tracks.
- Reloading the page restores the open sticker with its added sound; reopening from Recent
  stickers and from the pack's Edit button; Update in pack; the pack `.zip` containing `01.m4a`.
- `npm test` covers the timeline rules, loudness and limiter maths, WAV encoding, the project
  reducer, audio file detection, Myinstants link parsing and the storage pruning rules.

The extension route was checked in Edge with the extension loaded, against WhatsApp Web
2.3000.1057720153, **signed out**:

- The site detects the extension, builds the pair and hands it over; WhatsApp Web opens with the
  card, the sticker preview and its sound.
- The handed-over WebP is a valid animated WebP whose `sound-sha256` equals the SHA-256 of the
  handed-over Ogg, and the Ogg is mono Opus that the browser decodes to the right length.
- WhatsApp Web's own check for received stickers (`checkReceivedStickerBlob`) accepts the WebP and
  reads that same hash from it, and its three sound-sticker switches report on in the tab.
- The calls the extension makes match WhatsApp Web's own sticker send (`MediaPrep.sendToChat`
  with `options.stickerAudio`), and every module it uses is present in that build.
- Signed out, Send answers "not signed in"; a send request that doesn't follow a click is refused;
  closing the card removes the waiting sticker.

**Not covered by those checks: the send itself.** It needs a signed-in WhatsApp account. The
site's owner has since reported the whole route working on their own account; which browsers and
phones that covered isn't recorded here, and the automated checks used Edge only.

Editing the video's own sound was checked in Edge against the development server, with a test
video whose sound changes pitch every four seconds, by saving the sticker's sound and measuring it:

- Untouched, the sound is the part of the video that is shown, as long as the sticker.
- With the part set to 8–11 s, a start 1.5 s into the sticker and a half-second fade in, the
  saved sound is silent for 1.5 s, then plays exactly that part (fading in), then is silent to
  the end of the sticker.
- A fade alone leaves the sound tied to the picture; moving the picture trim leaves a hand-picked
  part where it is; the choice survives a reload; **Match the picture again** ties it back.
- A GIF and a still image with an added sound still make sound stickers (production build).

The GIF search was checked in Edge, **with GIPHY's API answered by a stand-in** (there was no key
to test with), and the previews and picked files coming from GIPHY's real CDN:

- Searching, showing more, switching between GIFs and stickers, and the messages for no results,
  a refused key (401) and a used-up limit (429).
- Picking a GIF or a sticker opens it in the editor, with no request to this app's own routes.
- A repeated search is answered from memory. Without a key the button is absent and nothing is
  requested from GIPHY.
- `npm test` covers reading GIPHY's documented response, including refusing links that don't
  point at GIPHY.

**Not tested: a real GIPHY key.** The request and the response format follow GIPHY's
documentation, and their API was confirmed to accept cross-origin requests from a browser, but no
live search has been run.

Framing, captions and the sound panel were checked in Edge against the development server, with
test pictures that are red on one half and blue on the other, by reading the pixels of the preview
and of the finished sticker:

- For a PNG, a GIF and an MP4: fit, crop, zoom to 50% and to 200%, dragging to the limits, the
  arrow keys, reset, and switching between fit and crop. The finished sticker is 512×512 and
  framed like the preview.
- Caption colour, size and position change the drawn text as expected; black text gets a white
  outline. Zoom and caption style survive a reload, and a sticker whose saved settings had those
  fields removed (as an earlier version wrote them) opens as before.
- The sound cards fold and unfold, and the folded card sums its settings up. The mix the preview
  is given while one sound plays on its own was measured: only that sound, at its place. A
  sticker made in that state still has both sounds. The line on each waveform runs only while its
  sound is heard.
- The PNG, the clip with sound and the GIF for WhatsApp's own sticker maker show the chosen part;
  a photo that was only made smaller comes out at full size.
- Dragging a selection slides the picture trim and a sound's part without changing their length,
  and stops at both ends. A fade set before a selection was squeezed is still there afterwards.
- With an emulated touch screen at phone size: swipes over the preview and over a trim scroll the
  page or move the picture as described under [Framing and captions](#framing-and-captions), and
  nothing is wider than the screen.
- `npm test` covers the layout for every framing (including that the default is unchanged), the
  limits on moving, caption colours, and the fade rules.

Those touch checks used synthetic touch events in a desktop browser. **Not tested on a real
phone:** how dragging the preview and the trim feels under a finger, and pinch gestures (there are
none: zoom is the slider).

Shrinking [clips that don't fit](#clips-that-dont-fit) was checked in Edge against the development
server and the production build, with six 10-second clips: parts of Big Buck Bunny, Sintel and a
jellyfish video (720p), a zooming fractal and a rotating test card (both with grain added), and
pure noise. Each finished sticker was read back from the page:

- At the full 10 seconds, fitted and cropped, every clip but the noise becomes a sticker, in under
  5 seconds on a desktop with the production build. Each is an animated WebP of 512×512 that the
  browser decodes, of 452 to 477 KB and 10 seconds. Cropped, Big Buck Bunny comes out at 5 frames
  a second and quality 5, the jellyfish at 7.5 and quality 9; Sintel still fits the usual way,
  at 12.
- The version before refused Big Buck Bunny cropped at 6, 8 and 10 seconds, the fractal cropped
  at 8 and 10 and fitted at 10, and the jellyfish and the test card cropped at 10. All of those
  are made now. So are trims of 3 to 8 seconds and the 10 and 12 fps settings.
- Where both versions make a sticker (same frame rate, same file size), the new one is closer to
  the source: VMAF against the source frames is 49 against 34 for Big Buck Bunny cropped at
  5 seconds, 76 against 61 for the jellyfish at 8, and 61 against 47 for the fractal at 6. Frames
  put side by side agree with the scores.
- Ten seconds of pure noise is refused, with a message that says what to do; trimmed to 2 or
  3 seconds, or zoomed out to 40%, it is made. A still of pure noise that fills the sticker is
  made at quality 19.
- Two GIFs (150 frames at 15 a second, and 80 frames at 10, which only needs harder compression),
  a clip with a caption, and a zoomed-out picture are shrunk the same way. Cancelling while a clip
  is being shrunk leaves the editor ready, and making the sticker again works.
- The size estimate was compared with the real size. For a picture that doesn't fill the sticker
  (a 16:9 clip fitted, or zoomed out) it used to come out 5 to 15% low, which cost a second full
  encode; it is now within 5% either way, and the conversions measured needed one.
- At phone width, in the light and dark themes, the trim hint, the progress line and the notes
  on the finished sticker fit the screen.
- The checks above for framing, the files for WhatsApp's own sticker maker, the sound panel, the
  video's own sound, the GIF search and the hand-over to the extension were run again afterwards.
- `npm test` covers the choice of frame rate and the size estimate.

VMAF scores each frame against the source; it says nothing about how smooth the motion is. Where
to stop compressing harder and start dropping frames (quality 5, `LOWEST_USUAL_QUALITY` in
`lib/sticker/shrink.ts`) is a judgement made from these measurements, not something viewers were
asked about. **Not tested: these stickers in WhatsApp itself.** They are within its published
limits, but how a sticker of 4 or 5 frames a second looks there has not been seen.

Also not yet tested: recording from a real microphone, how the sound preview sounds (sync with the
picture was only reasoned about, not listened to), the Myinstants search from Vercel's servers,
and the AAC fallback encoder on a browser without a built-in one (Firefox). Also still untested:
Safari and iPhone, real phones in general, importing the `.wastickers` file into the Sticker Maker
apps, **WhatsApp itself (including whether its sticker maker keeps the clip's sound on your
phone)**, and installing the site to a home screen (including sharing a post into it from Android).
