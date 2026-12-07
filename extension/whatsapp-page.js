// Runs inside WhatsApp Web's own page (MAIN world), because only code there can reach WhatsApp
// Web's upload and send functions. It does two things:
//
// 1. Switches sound stickers on for this page. WhatsApp ships the feature switched off for most
//    accounts; this flips the three switches in this tab only. Nothing changes on the account.
// 2. When the Stickify card asks, uploads the sound and sends the sticker with the sound attached,
//    through WhatsApp's normal code, so it is end-to-end encrypted like any other message.
//
// It builds no messages of its own, reads no chats, and sends only after a click on the card:
// one sticker at a time, to the open chat or to the person's own chat.
//
// The approach (which WhatsApp Web modules to call, and how) follows, and parts are adapted from,
// github.com/xaviermsd/whatsapp-audio-stickers-india (extension/wa/sender.js), MIT License,
// Copyright (c) 2026 Worklancio. The full notice is in THIRD-PARTY-NOTICES.txt.

(() => {
  "use strict";
  if (window.__stickifyCompanion) return;
  window.__stickifyCompanion = true;

  const TAG = "stickify-companion-wa";
  const COOLDOWN_MS = 3000;
  const SOUND_SWITCHES = [
    "sound_stickers_consumption_enabled",
    "sound_stickers_creation_enabled",
    "sound_stickers_audio_playing_enabled",
  ];
  const GATES = ["isSoundStickerConsumptionEnabled", "isSoundStickerCreationEnabled", "isSoundStickerPlaybackEnabled"];
  const MODULES = [
    "WAWebChatCollection",
    "WAWebUserPrefsMeUser",
    "WAWebMmsMediaTypes",
    "WAWebUploadManagerMainThread",
    "WAWebUploadManager",
    "WAWebSoundStickerUtils",
    "WAWebSoundStickerGating",
    "WAWebABProps",
    "WAWebMediaOpaqueData",
    "WAWebMediaPrep",
    "WAWebSendMsgResultAction",
  ];

  let lastSend = 0;
  let busy = false;

  /* ------------------------------------------------ WhatsApp Web's modules */

  function mod(name) {
    try {
      if (typeof window.importNamespace === "function") {
        const found = window.importNamespace(name);
        if (found) return found;
      }
    } catch {
      /* try require */
    }
    try {
      if (typeof window.require === "function") return window.require(name);
    } catch {
      /* not loaded */
    }
    return null;
  }

  const def = (module) => (module && module.default) || module;

  function loaderReady() {
    return typeof window.require === "function" && typeof window.__d === "function";
  }

  // True once WhatsApp Web's code has loaded. That happens on the sign-in screen too.
  function isReady() {
    if (!loaderReady()) return false;
    const chats = mod("WAWebChatCollection");
    return Boolean(chats && chats.ChatCollection);
  }

  // The signed-in account's own address, or null on the sign-in screen.
  function myWid() {
    const prefs = mod("WAWebUserPrefsMeUser");
    for (const getter of ["getMaybeMePnUser", "getMeUserOrThrow", "getMaybeMeLidUser"]) {
      try {
        const wid = prefs && prefs[getter] && prefs[getter]();
        if (wid) return wid;
      } catch {
        /* next getter */
      }
    }
    return null;
  }

  // Signed in: WhatsApp knows whose account this is, or the chat list is on screen.
  function signedIn() {
    return isReady() && Boolean(myWid() || document.querySelector("#side, #pane-side"));
  }

  /* ------------------------------------------------------ sound switches */

  function enableSoundStickers() {
    if (!loaderReady()) return;
    const props = mod("WAWebABProps");
    if (props && typeof props.getABPropConfigValue === "function" && !props.getABPropConfigValue.__stickify) {
      const original = props.getABPropConfigValue;
      const wrapped = function (name) {
        if (SOUND_SWITCHES.includes(name)) return true;
        return original.apply(this, arguments);
      };
      wrapped.__stickify = true;
      try {
        props.getABPropConfigValue = wrapped;
      } catch {
        /* read-only in this build; the gates below are the fallback */
      }
    }
    const gating = mod("WAWebSoundStickerGating");
    if (!gating) return;
    for (const gate of GATES) {
      try {
        if (typeof gating[gate] === "function" && gating[gate]() !== true) gating[gate] = () => true;
      } catch {
        /* skip */
      }
    }
  }

  // WhatsApp re-reads its settings a few seconds after start, so keep at it for a while.
  function keepSoundStickersOn() {
    let tries = 0;
    const early = setInterval(() => {
      tries++;
      enableSoundStickers();
      if (tries > 600 || isReady()) clearInterval(early);
    }, 100);
    for (const ms of [3000, 7000, 12000, 20000, 40000]) setTimeout(enableSoundStickers, ms);
  }

  /* -------------------------------------------------------------- sending */

  function failure(code, step, cause) {
    const error = new Error(code);
    error.step = step;
    error.cause = cause;
    return error;
  }

  function toBase64(value) {
    if (!value) return value;
    if (typeof value === "string") return value;
    const bytes = value instanceof Uint8Array ? value : new Uint8Array(value);
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return btoa(binary);
  }

  async function sha256(bytes) {
    return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  }

  async function targetChat(target) {
    const chats = mod("WAWebChatCollection").ChatCollection;
    if (target !== "me") return chats.getActive ? chats.getActive() : null;
    const wid = myWid();
    if (!wid) return null;
    const chat = chats.get(wid) || chats.get(wid._serialized || String(wid));
    if (chat) return chat;
    const find = mod("WAWebFindChatAction");
    if (find && find.findOrCreateLatestChat) {
      const found = await find.findOrCreateLatestChat(wid, "forwardSelectedModals");
      return (found && found.chat) || found;
    }
    return null;
  }

  // Stands in for WhatsApp's upload logger: any call on it does nothing.
  const quietLogger = new Proxy(function () {}, { get: () => quietLogger, apply: () => quietLogger });

  async function uploadSound(sticker, chat, signal) {
    const types = mod("WAWebMmsMediaTypes");
    const originFor = def(mod("WAWebMediaGetUploadOriginForChat"));
    let uploadOrigin = 1;
    try {
      if (typeof originFor === "function") uploadOrigin = originFor(chat);
    } catch {
      /* keep 1 */
    }
    const params = {
      blob: new Blob([sticker.audio], { type: sticker.mimetype }),
      type: types && types.MEDIA_TYPES ? types.MEDIA_TYPES.AUDIO : "audio",
      signal,
      uploadQpl: quietLogger,
      uploadOrigin,
      fileOrigin: undefined,
      userUploadAttemptCount: 0,
      forwardedFromWeb: false,
      isViewOnce: false,
      isHdPhoto: false,
    };
    const main = def(mod("WAWebUploadManagerMainThread"));
    if (main && main.encryptAndUpload) {
      const makeMetrics = def(mod("WAWebCreateMediaUploadMetrics"));
      let metrics;
      try {
        metrics = typeof makeMetrics === "function" ? makeMetrics(params) : undefined;
      } catch {
        metrics = undefined;
      }
      try {
        return await main.encryptAndUpload(params, metrics);
      } catch (error) {
        if (signal.aborted) throw error;
        /* fall through to the older upload manager */
      }
    }
    const fallback = def(mod("WAWebUploadManager"));
    if (fallback && fallback.encryptAndUpload) return fallback.encryptAndUpload(params);
    throw new Error("no upload manager");
  }

  async function waitForAck(message, ms) {
    const ack = mod("WAWebAck");
    const SENT = ack && ack.ACK ? ack.ACK.SENT : 1;
    const until = Date.now() + ms;
    while (Date.now() < until) {
      const value = message.ack !== undefined ? message.ack : message.attributes && message.attributes.ack;
      if (typeof value === "number" && value < 0) throw new Error("rejected");
      if (typeof value === "number" && value >= SENT) return;
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
  }

  // sticker: { webp: Uint8Array, audio: Uint8Array, mimetype, seconds, side }; target: "open" | "me"
  async function send(sticker, target) {
    if (busy || Date.now() - lastSend < COOLDOWN_MS) throw failure("waitCooldown", "start");
    if (!signedIn()) throw failure("notReady", "start");
    busy = true;
    try {
      enableSoundStickers();

      let chat;
      try {
        chat = await targetChat(target);
      } catch (error) {
        throw failure("sendFailed", "chat", error);
      }
      if (!chat) throw failure(target === "me" ? "sendFailed" : "openChatFirst", "chat");
      if (chat.isReadOnly || chat.canSend === false) throw failure("chatReadOnly", "chat");

      let upload;
      try {
        upload = await uploadSound(sticker, chat, new AbortController().signal);
      } catch (error) {
        throw failure("sendFailed", "upload", error);
      }
      if (!upload || !upload.mediaKey || !(upload.directPath || upload.url)) {
        throw failure("sendFailed", "upload", new Error("incomplete upload result"));
      }

      const stickerAudio = {
        deprecatedMms3Url: upload.url,
        directPath: upload.directPath,
        mediaKey: toBase64(upload.mediaKey),
        mediaKeyTimestamp: upload.mediaKeyTimestamp,
        // Must equal the "sound-sha256" inside the sticker file, or WhatsApp won't play the sound.
        filehash: toBase64(await sha256(sticker.audio)),
        encFilehash: toBase64(upload.encFilehash),
        size: sticker.audio.length,
        mimetype: sticker.mimetype,
        duration: Math.max(1, Math.round(sticker.seconds)),
      };
      // WhatsApp's own checks, the ones its sticker picker runs before sending a sound sticker.
      const utils = mod("WAWebSoundStickerUtils");
      if (utils && typeof utils.isCompleteStickerAudio === "function" && !utils.isCompleteStickerAudio(stickerAudio)) {
        throw failure("sendFailed", "audio", new Error("WhatsApp calls the sound incomplete"));
      }
      if (utils && typeof utils.canCarryStickerAudio === "function" && chat.id && !utils.canCarryStickerAudio(chat.id)) {
        throw failure("chatNoSound", "audio");
      }

      const opaque = def(mod("WAWebMediaOpaqueData"));
      const MediaPrep = def(mod("WAWebMediaPrep"));
      if (!opaque || !MediaPrep) throw failure("sendFailed", "prepare", new Error("media modules missing"));

      let result;
      try {
        const mediaBlob = await opaque.createFromData(new Blob([sticker.webp], { type: "image/webp" }), "image/webp");
        const prep = new MediaPrep(
          "sticker",
          Promise.resolve({
            type: "sticker",
            mediaBlob,
            mimetype: "image/webp",
            size: sticker.webp.length,
            fullWidth: sticker.side,
            fullHeight: sticker.side,
            isAnimated: true,
            emojis: ["🔊"],
            // The same hash the sticker file carries, so this WhatsApp Web can play the sound too.
            stickerSoundSha256: stickerAudio.filehash,
          })
        );
        result = await prep.sendToChat({ chat, options: { stickerAudio } });
      } catch (error) {
        throw failure("sendFailed", "send", error);
      }

      const results = mod("WAWebSendMsgResultAction");
      const OK = results && results.SendMsgResult ? results.SendMsgResult.OK : undefined;
      if (result && OK !== undefined && result.messageSendResult !== OK) {
        throw failure("sendFailed", "result", new Error("result " + String(result.messageSendResult)));
      }

      const message = result && result.msg;
      lastSend = Date.now();
      if (message) await waitForAck(message, 30000).catch(() => {});
      const carried = message && (message.stickerAudio || (message.attributes && message.attributes.stickerAudio));
      return { withSound: !message || Boolean(carried) };
    } finally {
      busy = false;
    }
  }

  // What a bug report needs: which WhatsApp Web parts are visible. No chats, names or numbers.
  function diagnostics() {
    let version = "";
    try {
      version = (window.Debug && window.Debug.VERSION) || "";
    } catch {
      /* none */
    }
    const missing = MODULES.filter((name) => !mod(name));
    return "WhatsApp Web " + (version || "?") + (missing.length ? "; missing " + missing.join(", ") : "; all parts found");
  }

  /* --------------------------------------------------- talking to the card */

  function reply(message) {
    window.postMessage({ tag: TAG, to: "card", ...message }, location.origin);
  }

  window.addEventListener("message", async (event) => {
    if (event.source !== window || event.origin !== location.origin) return;
    const data = event.data;
    if (!data || data.tag !== TAG || data.to !== "page") return;
    if (data.op === "status") {
      reply({ id: data.id, ok: true, signedIn: signedIn() });
      return;
    }
    if (data.op !== "send") return;
    // A send must follow a real click in this tab (the card's Send button), never a script.
    if (!navigator.userActivation || !navigator.userActivation.isActive) {
      reply({ id: data.id, ok: false, error: "sendFailed", detail: "no click" });
      return;
    }
    try {
      const sticker = data.sticker;
      const result = await send(
        {
          webp: new Uint8Array(sticker.webp),
          audio: new Uint8Array(sticker.audio),
          mimetype: String(sticker.mimetype),
          seconds: Number(sticker.seconds) || 1,
          side: Number(sticker.side) || 512,
        },
        data.target === "me" ? "me" : "open"
      );
      reply({ id: data.id, ok: true, withSound: result.withSound });
    } catch (error) {
      const cause = error && error.cause ? String(error.cause.message || error.cause).slice(0, 160) : "";
      reply({
        id: data.id,
        ok: false,
        error: String((error && error.message) || "sendFailed"),
        detail: [error && error.step, cause, diagnostics()].filter(Boolean).join(" · "),
      });
    }
  });

  keepSoundStickersOn();
})();
