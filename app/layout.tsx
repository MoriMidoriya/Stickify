import type { Metadata, Viewport } from "next";
import { AppToaster } from "@/components/AppToaster";
import { anton, geistMono, geistSans } from "./fonts";
import "./globals.css";

export const metadata: Metadata = {
  title: "Stickify: turn GIFs and videos into WhatsApp stickers",
  description:
    "Paste an X, Tenor or GIPHY link (or drop a file) and get a WhatsApp-ready animated sticker: 512x512 WebP, under 500 KB. Converted in your browser.",
  applicationName: "Stickify",
  keywords: ["WhatsApp sticker maker", "GIF to sticker", "animated WebP", "X video to sticker"],
  openGraph: {
    title: "Stickify: GIFs and videos to WhatsApp stickers",
    description:
      "Paste a link or drop a file. Get a 512x512 animated WebP sticker under 500 KB, made in your browser.",
    type: "website",
  },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f3f5f4" },
    { media: "(prefers-color-scheme: dark)", color: "#0b141a" },
  ],
};

/**
 * Applies a saved light/dark choice before the first paint, so the page never
 * flashes the wrong theme. With no saved choice the OS preference applies (CSS).
 */
const themeScript = `(function(){try{var t=localStorage.getItem("stickify-theme");if(t==="light"||t==="dark")document.documentElement.setAttribute("data-theme",t)}catch(e){}})()`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} ${anton.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="flex min-h-full flex-col">
        {children}
        <AppToaster />
      </body>
    </html>
  );
}
