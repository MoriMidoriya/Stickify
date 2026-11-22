import { Anton, Geist, Geist_Mono } from "next/font/google";

export const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

export const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

/** Condensed display face used for meme captions drawn onto stickers. */
export const anton = Anton({
  weight: "400",
  variable: "--font-anton",
  subsets: ["latin", "latin-ext"],
  display: "swap",
});
