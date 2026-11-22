import type { MetadataRoute } from "next";

/**
 * Web app manifest: lets people add Stickify to their home screen, and on
 * Android makes it appear in the system share sheet, so a post can be shared
 * from the X app straight into the converter (it arrives as /?text=...).
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Stickify: WhatsApp sticker maker",
    short_name: "Stickify",
    description: "Turn GIFs and short videos from X, Tenor or GIPHY into WhatsApp stickers.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#0b141a",
    theme_color: "#00a884",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    share_target: {
      action: "/",
      method: "GET",
      params: { title: "title", text: "text", url: "url" },
    },
  };
}
