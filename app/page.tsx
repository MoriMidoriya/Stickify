import { HowToGuide } from "@/components/HowToGuide";
import { StickerStudio } from "@/components/StickerStudio";
import { ThemeToggle } from "@/components/ThemeToggle";
import { gifSearchEnabled } from "@/lib/client/gifs";

function Logo() {
  return (
    <svg viewBox="0 0 64 64" className="size-9" aria-hidden>
      <rect width="64" height="64" rx="14" fill="#00a884" />
      <path d="M19 13h19l13 13v19a6 6 0 0 1-6 6H19a6 6 0 0 1-6-6V19a6 6 0 0 1 6-6z" fill="#fff" />
      <path d="M38 13v8a5 5 0 0 0 5 5h8z" fill="#b9eedd" />
      <circle cx="25" cy="31" r="3" fill="#008069" />
      <circle cx="38" cy="33" r="3" fill="#008069" />
      <path d="M24 40c3 4 12 4.500 15 1" fill="none" stroke="#008069" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

export default function Home() {
  return (
    <>
      <header className="mx-auto flex w-full max-w-4xl items-center justify-between px-4 pt-5 sm:px-6">
        <div className="flex items-center gap-2.5">
          <Logo />
          <span className="text-lg font-semibold tracking-tight text-fg">Stickify</span>
        </div>
        <ThemeToggle />
      </header>

      <main className="mx-auto w-full max-w-4xl flex-1 px-4 pb-16 sm:px-6">
        <div className="py-7 sm:py-10">
          <h1 className="max-w-2xl text-3xl font-semibold tracking-tight text-fg sm:text-4xl">
            Turn any GIF or clip into a WhatsApp sticker
          </h1>
          <p className="mt-3 max-w-2xl text-base text-muted">
            Paste a link from X, Tenor or GIPHY, {gifSearchEnabled ? "search for a GIF, " : ""}or drop
            in a file. You get a 512×512 animated
            sticker that fits WhatsApp&apos;s 500 KB limit, made right here in your browser. Add
            your voice or a sound to send it as a sound sticker.
          </p>
        </div>

        {/* Only a yes/no reaches the browser; the token itself stays on the server. */}
        <StickerStudio
          telegramEnabled={Boolean(process.env.TELEGRAM_BOT_TOKEN)}
          soundLibraryEnabled={process.env.STICKIFY_DISABLE_SOUND_LIBRARY !== "1"}
        />
        <HowToGuide />
      </main>

      <footer className="border-t border-line">
        <div className="mx-auto w-full max-w-4xl px-4 py-6 text-xs leading-5 text-muted sm:px-6">
          Stickify is an independent tool and is not affiliated with WhatsApp, X, Tenor, GIPHY or
          Myinstants. Only make stickers from media and sounds you have the right to use.
        </div>
      </footer>
    </>
  );
}
