# Stickify Companion

A small browser extension that sends sound stickers made on Stickify. It is unofficial: WhatsApp
did not make it and does not approve tools like it.

## Why it exists

In WhatsApp, a sound sticker is an ordinary sticker with a sound file attached at the moment it is
sent. Two things stop a website from doing that:

- A website cannot send WhatsApp messages.
- WhatsApp's own sticker maker only shows its audio button on accounts where WhatsApp has switched
  the feature on. Most accounts don't have it yet.

WhatsApp Web already contains the code to send a sticker with a sound. The extension switches that
code on in your own WhatsApp Web tab and uses it to send the sticker Stickify made.

## Install

It is not in the Chrome Web Store, so it is loaded by hand. This works in Chrome, Edge and Brave on
a computer, not on a phone.

1. Download `stickify-companion.zip` from the Stickify site (the result card of a sound sticker
   links to it) and unzip it. From a checkout of this repository, use this `extension/` folder.
2. Open `chrome://extensions` and switch on **Developer mode**.
3. Press **Load unpacked** and choose the folder.
4. Reload the Stickify page.

To update it, replace the folder's contents and press the reload arrow on the extension's card.

## Use

1. On Stickify, make a sticker with sound and press **Open in WhatsApp Web**.
2. WhatsApp Web opens with a Stickify card in the bottom right corner. Sign in if asked.
3. Open a chat and press **Send to this chat**, or press **Send to myself**.
4. On your phone, tap the sticker and choose **Add to Favorites**.

## What each file does

| File | Runs on | Job |
| --- | --- | --- |
| `site.js` | the Stickify site | Tells the page the extension is installed and takes the finished sticker from it. |
| `background.js` | the extension | Holds the sticker until WhatsApp Web asks for it, and opens or focuses WhatsApp Web. |
| `whatsapp.js` | WhatsApp Web | Shows the card with the sticker and the Send buttons. |
| `whatsapp-page.js` | WhatsApp Web's own page | Switches sound stickers on and sends, using WhatsApp Web's upload and send code. |

## What it does and doesn't do

- It sends only when you press a Send button on the card: one sticker, to the open chat or to your
  own chat, with a 3 second gap between sends. A send that doesn't follow a click is refused.
- The sticker and sound go through WhatsApp's normal upload and are end-to-end encrypted like any
  other message.
- It makes no network requests of its own and has no server. It does not read your chats, contacts
  or messages.
- The sticker waits in the browser's session storage and is removed when it is sent, when you close
  the card, or when the browser closes.
- Permissions: `storage`, and access to `web.whatsapp.com`. It also runs on the Stickify site
  listed in `manifest.json`.

## Limits and risks

- It depends on parts of WhatsApp Web that are not meant for other software. When WhatsApp changes
  them it stops working until it is updated. The card then shows a "Details" line; include it when
  you report the problem.
- WhatsApp's terms don't allow unofficial tools. This one sends single messages by hand, but use it
  at your own risk.
- The sound plays for people whose WhatsApp supports sound stickers. Others see the sticker without
  sound.
- Sticker and sound must each be under 1 MB, and the sound at most 30 seconds. Stickify keeps both
  well inside that.

## Developing

`manifest.json` lists the sites the extension talks to. `npm run extension` (also run by
`npm run dev` and `npm run build`) zips this folder to `public/stickify-companion.zip` and adds the
deployment's own address, from `NEXT_PUBLIC_SITE_URL` or Vercel's `VERCEL_PROJECT_PRODUCTION_URL`,
to that list. A zip built on Vercel leaves the `localhost` entries out, since those are only for
development. To use the folder directly with another domain, add it to the first `matches` list.

## Credit

The way of sending through WhatsApp Web follows
[whatsapp-audio-stickers-india](https://github.com/xaviermsd/whatsapp-audio-stickers-india) (MIT,
© 2026 Worklancio); see `THIRD-PARTY-NOTICES.txt`. WhatsApp is a trademark of WhatsApp LLC.
