// Service worker. Holds the sticker handed over by the Stickify page until WhatsApp Web asks for
// it, and brings WhatsApp Web to the front. It makes no network requests and sends no messages:
// sending happens in the WhatsApp Web tab, and only when the person presses Send there.

const WA_URL = "https://web.whatsapp.com/";
const PENDING = "pending";
// Base64 of a 1 MB sticker plus a 1 MB sound fits under this.
const MAX_BASE64_CHARS = 3000000;
const BASE64 = /^[A-Za-z0-9+/]+=*$/;

function clean(sticker) {
  if (!sticker || typeof sticker !== "object") throw new Error("bad");
  const webp = String(sticker.webp || "");
  const audio = String(sticker.audio || "");
  if (!BASE64.test(webp) || !BASE64.test(audio)) throw new Error("bad");
  if (webp.length + audio.length > MAX_BASE64_CHARS) throw new Error("tooLarge");
  return {
    webp,
    audio,
    mimetype: String(sticker.mimetype || "").slice(0, 60),
    seconds: Math.max(0, Math.min(60, Number(sticker.seconds) || 0)),
    side: Math.max(64, Math.min(512, Number(sticker.side) || 512)),
    name: String(sticker.name || "Sticker").slice(0, 80),
    at: Date.now(),
  };
}

// Brings WhatsApp Web to the front, opening it if needed, and tells it a sticker is waiting.
async function showWhatsApp() {
  const [tab] = await chrome.tabs.query({ url: WA_URL + "*" });
  if (!tab) {
    await chrome.tabs.create({ url: WA_URL });
    return;
  }
  await chrome.tabs.update(tab.id, { active: true });
  await chrome.windows.update(tab.windowId, { focused: true });
  try {
    await chrome.tabs.sendMessage(tab.id, { type: "pending" });
  } catch {
    // The tab was open before the extension was installed, so our scripts are not in it yet.
    await chrome.tabs.reload(tab.id);
  }
}

// True when the message came from a page the manifest lists as a Stickify site (any port).
function fromSite(sender) {
  let url;
  try {
    url = new URL(sender.url);
  } catch {
    return false;
  }
  return chrome.runtime.getManifest().content_scripts[0].matches.some((pattern) => {
    const parts = /^(https?):\/\/([^/]+)\//.exec(pattern);
    return Boolean(parts) && url.protocol === parts[1] + ":" && url.hostname === parts[2];
  });
}

function fromWhatsApp(sender) {
  return Boolean(sender && sender.url && sender.url.startsWith(WA_URL));
}

async function handle(message, sender) {
  if (!message || typeof message.type !== "string") throw new Error("bad");
  if (message.type === "handoff") {
    if (!fromSite(sender)) throw new Error("bad");
    await chrome.storage.session.set({ [PENDING]: clean(message.sticker) });
    await showWhatsApp();
    return { ok: true };
  }
  if (message.type === "pending.get") {
    if (!fromWhatsApp(sender)) throw new Error("bad");
    const stored = await chrome.storage.session.get(PENDING);
    return { ok: true, sticker: stored[PENDING] || null };
  }
  if (message.type === "pending.clear") {
    if (!fromWhatsApp(sender)) throw new Error("bad");
    await chrome.storage.session.remove(PENDING);
    return { ok: true };
  }
  throw new Error("bad");
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  // Only this extension's own content scripts may talk to it.
  if (!sender || sender.id !== chrome.runtime.id) return false;
  handle(message, sender).then(respond, (error) =>
    respond({ ok: false, error: String((error && error.message) || error).slice(0, 40) })
  );
  return true;
});

// The toolbar button opens Stickify (the first site in the manifest).
chrome.action.onClicked.addListener(() => {
  const site = chrome.runtime.getManifest().content_scripts[0].matches[0].replace(/\*$/, "");
  chrome.tabs.create({ url: site });
});
