// Runs on WhatsApp Web (isolated world). Shows a small card with the sticker that Stickify handed
// over, and passes it to the page script when the person presses Send. It has no access to
// WhatsApp's data and makes no network requests.

(() => {
  "use strict";
  const TAG = "stickify-companion-wa";
  const HOST_ID = "stickify-companion-card";
  const COOLDOWN_MS = 3200;

  const MESSAGES = {
    notReady: "WhatsApp Web is still loading, or you are not signed in. Wait until your chats appear, then press Send again.",
    openChatFirst: "Open the chat you want to send it to, then press Send to this chat.",
    chatReadOnly: "You can't send messages in this chat. Pick another one.",
    chatNoSound: "WhatsApp doesn't allow sound stickers in channels, status updates or chats with bots. Pick another chat.",
    waitCooldown: "Give it a few seconds between sends, then try again.",
    sendFailed:
      "WhatsApp didn't take the sticker. Reload WhatsApp Web, wait until your chats appear and try again. If it keeps failing, WhatsApp Web has probably changed and the extension needs an update.",
    reload: "The extension was updated. Reload WhatsApp Web and send the sticker from Stickify again.",
  };

  const STYLES = `
    :host { all: initial; }
    .card {
      position: fixed; right: 20px; bottom: 88px; z-index: 2147483000; width: 320px; max-width: calc(100vw - 40px);
      box-sizing: border-box; padding: 14px; border-radius: 16px;
      background: #ffffff; color: #111b21; border: 1px solid #d1d7db;
      box-shadow: 0 12px 32px rgba(11, 20, 26, 0.24);
      font: 14px/1.45 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
    }
    .head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .title { font-weight: 600; font-size: 15px; }
    .close {
      width: 28px; height: 28px; border: 0; border-radius: 50%; background: transparent; color: inherit;
      font-size: 20px; line-height: 1; cursor: pointer;
    }
    .close:hover { background: rgba(134, 150, 160, 0.2); }
    .sticker { display: flex; gap: 12px; align-items: center; margin-top: 10px; }
    .sticker img {
      width: 84px; height: 84px; border-radius: 10px; flex: none; object-fit: contain;
      background: repeating-conic-gradient(rgba(134, 150, 160, 0.18) 0% 25%, transparent 0% 50%) 50% / 14px 14px;
    }
    .name { font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 190px; }
    .muted { color: #667781; font-size: 12px; }
    .buttons { display: flex; flex-direction: column; gap: 8px; margin-top: 12px; }
    button.action {
      min-height: 38px; padding: 0 14px; border-radius: 10px; border: 1px solid #d1d7db; background: transparent;
      color: inherit; font: inherit; font-weight: 500; cursor: pointer;
    }
    button.action.primary { background: #00a884; border-color: #00a884; color: #ffffff; }
    button.action.small { min-height: 30px; padding: 0 10px; font-size: 12px; margin-top: 6px; }
    button.action:disabled { opacity: 0.55; cursor: default; }
    .status { margin-top: 10px; font-size: 13px; }
    .status.good { color: #008069; }
    .status.bad { color: #c0392b; }
    .detail { margin-top: 6px; font-size: 11px; color: #667781; word-break: break-word; user-select: text; }
    .note { margin-top: 10px; font-size: 11px; color: #667781; }
    .signin { display: none; margin-top: 6px; font-size: 13px; }
    .card.waiting { width: 250px; bottom: 20px; }
    .card.waiting .signin { display: block; }
    .card.waiting .sticker, .card.waiting .buttons, .card.waiting .status,
    .card.waiting .detail, .card.waiting .note { display: none; }
    @media (prefers-color-scheme: dark) {
      .card { background: #1f2c33; color: #e9edef; border-color: #2f3b43; }
      .muted, .detail, .note { color: #8696a0; }
      button.action { border-color: #3b4a54; }
      .status.good { color: #25d366; }
      .status.bad { color: #ff7b6b; }
    }
  `;

  let current = null; // { host, urls, audio }
  const waiting = new Map();
  let nextId = 1;

  function alive() {
    try {
      return Boolean(chrome.runtime && chrome.runtime.id);
    } catch {
      return false;
    }
  }

  function fromBase64(text) {
    const binary = atob(text);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  /* ------------------------------------------------- the page script */

  window.addEventListener("message", (event) => {
    if (event.source !== window || event.origin !== location.origin) return;
    const data = event.data;
    if (!data || data.tag !== TAG || data.to !== "card") return;
    const done = waiting.get(data.id);
    if (done) {
      waiting.delete(data.id);
      done(data);
    }
  });

  function askPage(op, details, timeoutMs) {
    return new Promise((resolve) => {
      const id = nextId++;
      const timer = setTimeout(() => {
        waiting.delete(id);
        resolve({ ok: false, error: "sendFailed", detail: "no answer from the page script" });
      }, timeoutMs);
      waiting.set(id, (answer) => {
        clearTimeout(timer);
        resolve(answer);
      });
      window.postMessage({ tag: TAG, to: "page", op, id, ...details }, location.origin);
    });
  }

  // Signed in to WhatsApp Web: the chat list is on screen, or WhatsApp's own code says so.
  async function signedIn() {
    if (document.querySelector("#side, #pane-side")) return true;
    const answer = await askPage("status", {}, 1500);
    return Boolean(answer.ok && answer.signedIn);
  }

  /* -------------------------------------------------------- the card */

  function close() {
    if (!current) return;
    clearInterval(current.poll);
    if (current.audio) current.audio.pause();
    current.urls.forEach((url) => URL.revokeObjectURL(url));
    current.host.remove();
    current = null;
  }

  function show(stored) {
    close();
    const sticker = {
      webp: fromBase64(stored.webp),
      audio: fromBase64(stored.audio),
      mimetype: stored.mimetype,
      seconds: stored.seconds,
      side: stored.side,
    };
    const pictureUrl = URL.createObjectURL(new Blob([sticker.webp], { type: "image/webp" }));
    const soundUrl = URL.createObjectURL(new Blob([sticker.audio], { type: sticker.mimetype }));

    const host = el("div");
    host.id = HOST_ID;
    const root = host.attachShadow({ mode: "open" });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(STYLES);
    root.adoptedStyleSheets = [sheet];

    const card = el("div", "card");
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-label", "Stickify sound sticker");

    const head = el("div", "head");
    head.append(el("span", "title", "Stickify sound sticker"));
    const closeButton = el("button", "close", "×");
    closeButton.type = "button";
    closeButton.setAttribute("aria-label", "Close");
    head.append(closeButton);

    const row = el("div", "sticker");
    const picture = el("img");
    picture.src = pictureUrl;
    picture.alt = "The sticker";
    const info = el("div");
    info.append(el("div", "name", stored.name || "Sticker"));
    info.append(el("div", "muted", stored.seconds.toFixed(1) + "s of sound"));
    const playButton = el("button", "action small", "Play sound");
    playButton.type = "button";
    info.append(playButton);
    row.append(picture, info);

    const buttons = el("div", "buttons");
    const toChat = el("button", "action primary", "Send to this chat");
    toChat.type = "button";
    const toMe = el("button", "action", "Send to myself");
    toMe.type = "button";
    buttons.append(toChat, toMe);

    const status = el("div", "status");
    status.setAttribute("aria-live", "polite");
    const detail = el("div", "detail");
    const note = el(
      "div",
      "note",
      "Open a chat first, or send it to yourself and forward it from your phone. Unofficial: not made by WhatsApp."
    );

    // Shown small on the sign-in screen, so it doesn't cover the QR code.
    const signIn = el("div", "signin");
    signIn.append(el("div", "", "Sign in to WhatsApp Web. Your sticker is waiting here."));
    const showNow = el("button", "action small", "Show the sticker");
    showNow.type = "button";
    signIn.append(showNow);

    card.append(head, signIn, row, buttons, status, detail, note);
    root.append(card);
    document.documentElement.append(host);

    const audio = new Audio(soundUrl);
    current = { host, urls: [pictureUrl, soundUrl], audio, poll: 0 };
    const mine = current;

    function open() {
      clearInterval(mine.poll);
      card.classList.remove("waiting");
    }

    card.classList.add("waiting");
    async function check() {
      if (current === mine && (await signedIn()) && current === mine) open();
    }
    mine.poll = setInterval(check, 1500);
    check();
    showNow.addEventListener("click", open);

    function setStatus(text, tone, more) {
      status.textContent = text;
      status.className = "status" + (tone ? " " + tone : "");
      detail.textContent = more || "";
    }

    function setBusy(isBusy) {
      toChat.disabled = isBusy;
      toMe.disabled = isBusy;
    }

    async function send(target) {
      if (!alive()) {
        setStatus(MESSAGES.reload, "bad");
        return;
      }
      setBusy(true);
      setStatus("Sending…");
      const answer = await askPage("send", { target, sticker }, 90000);
      if (answer.ok && answer.withSound !== false) {
        setStatus(
          target === "me"
            ? "Sent to your own chat with the sound attached. Open it on your phone, tap the sticker and add it to Favorites to keep it."
            : "Sent with the sound attached. To keep it, tap the sticker on your phone and add it to Favorites.",
          "good"
        );
        // It has been sent once; don't offer it again the next time WhatsApp Web loads.
        chrome.runtime.sendMessage({ type: "pending.clear" }).catch(() => {});
      } else if (answer.ok) {
        setStatus(
          "WhatsApp sent the picture but left the sound off. Reload WhatsApp Web, wait ten seconds after your chats appear, and send it again.",
          "bad"
        );
      } else {
        const text = MESSAGES[answer.error] || MESSAGES.sendFailed;
        setStatus(text, "bad", text === MESSAGES.sendFailed && answer.detail ? "Details: " + answer.detail : "");
      }
      // WhatsApp gets one sticker at a time, with a short gap.
      setTimeout(() => setBusy(false), answer.ok ? COOLDOWN_MS : 600);
    }

    closeButton.addEventListener("click", () => {
      close();
      if (alive()) chrome.runtime.sendMessage({ type: "pending.clear" }).catch(() => {});
    });
    playButton.addEventListener("click", () => {
      audio.currentTime = 0;
      audio.play().catch(() => setStatus("This browser couldn't play the sound here. It is still attached.", ""));
    });
    toChat.addEventListener("click", () => send("open"));
    toMe.addEventListener("click", () => send("me"));
  }

  /* ----------------------------------------------- the service worker */

  async function loadPending() {
    if (!alive()) return;
    try {
      const answer = await chrome.runtime.sendMessage({ type: "pending.get" });
      if (answer && answer.ok && answer.sticker) show(answer.sticker);
    } catch {
      /* the extension was reloaded; nothing to show */
    }
  }

  chrome.runtime.onMessage.addListener((message) => {
    if (message && message.type === "pending") loadPending();
  });

  loadPending();
})();
