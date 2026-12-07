// Runs on the Stickify site (isolated world). Tells the page the extension is installed, and
// passes a finished sound sticker from the page to the extension. It reads nothing else on the
// page and makes no network requests.

(() => {
  "use strict";
  const TAG = "stickify-companion";

  // False once the extension has been reloaded or removed while this page stayed open.
  function alive() {
    try {
      return Boolean(chrome.runtime && chrome.runtime.id);
    } catch {
      return false;
    }
  }

  function post(message) {
    window.postMessage({ tag: TAG, from: "extension", ...message }, location.origin);
  }

  function announce() {
    if (alive()) post({ type: "ready", version: chrome.runtime.getManifest().version });
  }

  function toBase64(buffer) {
    const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return btoa(binary);
  }

  async function handoff(id, sticker) {
    if (!alive()) {
      post({ type: "result", id, ok: false, error: "reload" });
      return;
    }
    try {
      const answer = await chrome.runtime.sendMessage({
        type: "handoff",
        sticker: {
          webp: toBase64(sticker.webp),
          audio: toBase64(sticker.audio),
          mimetype: sticker.mimetype,
          seconds: sticker.seconds,
          side: sticker.side,
          name: sticker.name,
        },
      });
      post({ type: "result", id, ok: Boolean(answer && answer.ok), error: answer && answer.error });
    } catch {
      post({ type: "result", id, ok: false, error: alive() ? "failed" : "reload" });
    }
  }

  window.addEventListener("message", (event) => {
    if (event.source !== window || event.origin !== location.origin) return;
    const data = event.data;
    if (!data || data.tag !== TAG || data.from !== "page") return;
    if (data.type === "ping") announce();
    else if (data.type === "handoff" && typeof data.id === "string" && data.sticker) handoff(data.id, data.sticker);
  });

  announce();
})();
