import { ChevronDown, Info, Package, Smartphone, Volume2 } from "lucide-react";
import type { ReactNode } from "react";
import { COMPANION_DOWNLOAD } from "@/lib/client/companion";
import { gifSearchEnabled } from "@/lib/client/gifs";

/**
 * "How to add to WhatsApp" guide. Plain <details> elements: no JavaScript,
 * keyboard accessible, and readable by search engines.
 */

function Step({ number, children }: { number: number; children: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-accent-soft text-xs font-semibold text-accent">
        {number}
      </span>
      <span className="text-sm leading-6 text-fg">{children}</span>
    </li>
  );
}

function SoundSite({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="font-medium text-accent underline">
      {children}
    </a>
  );
}

function Route({
  icon,
  title,
  summary,
  open,
  children,
}: {
  icon: ReactNode;
  title: string;
  summary: string;
  open?: boolean;
  children: ReactNode;
}) {
  return (
    <details open={open} className="group rounded-xl border border-line bg-surface">
      <summary className="flex cursor-pointer list-none items-center gap-3 rounded-xl p-4 [&::-webkit-details-marker]:hidden">
        <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg bg-surface-2 text-accent">
          {icon}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-fg">{title}</span>
          <span className="block text-xs text-muted">{summary}</span>
        </span>
        <ChevronDown
          className="size-5 shrink-0 text-muted transition-transform group-open:rotate-180"
          aria-hidden
        />
      </summary>
      <div className="border-t border-line p-4">{children}</div>
    </details>
  );
}

export function HowToGuide() {
  return (
    <section aria-labelledby="how-to-heading" className="mt-10">
      <h2 id="how-to-heading" className="text-xl font-semibold text-fg">
        How to add your sticker to WhatsApp
      </h2>
      <p className="mt-1 max-w-2xl text-sm text-muted">
        WhatsApp doesn&apos;t let a website install stickers for you, so the last step happens in
        WhatsApp. There are three ways to do it.
      </p>

      <div className="mt-4 space-y-3">
        <Route
          open
          icon={<Volume2 className="size-5" aria-hidden />}
          title="As a sound sticker"
          summary="A sticker that plays your voice or a sound. Sent from WhatsApp Web on a computer."
        >
          <ol className="space-y-2.5">
            <Step number={1}>
              On a computer, in Chrome, Edge or Brave, install the{" "}
              <a href={COMPANION_DOWNLOAD} download className="font-medium text-accent underline">
                Stickify Companion extension
              </a>
              : unzip the download, open <code>chrome://extensions</code>, switch on{" "}
              <strong>Developer mode</strong>, press <strong>Load unpacked</strong> and choose the
              unzipped folder. You only do this once.
            </Step>
            <Step number={2}>
              In the editor, open <strong>Sound</strong> and keep the clip&apos;s own sound,{" "}
              <strong>record your voice</strong>, add an <strong>audio file</strong>, or{" "}
              <strong>find a sound</strong>. Under <strong>Adjust</strong>, each one can be trimmed,
              started later, made louder or quieter and faded, the clip&apos;s own sound included.
              Then press <strong>Create sticker</strong>.
            </Step>
            <Step number={3}>
              Press <strong>Open in WhatsApp Web</strong>. WhatsApp Web opens with a Stickify card
              showing your sticker.
            </Step>
            <Step number={4}>
              Open a chat and press <strong>Send to this chat</strong>, or press{" "}
              <strong>Send to myself</strong>. Nothing is sent before you press one of them.
            </Step>
            <Step number={5}>
              On your phone, tap the sticker and choose <strong>Add to Favorites</strong>. After
              that you can send it from your phone like any other sticker.
            </Step>
          </ol>
          <p className="mt-3 text-xs leading-5 text-muted">
            Why an extension? In WhatsApp a sound sticker is a sticker with a sound file attached at
            the moment it is sent. WhatsApp&apos;s own sticker maker can do that, but only on accounts
            where WhatsApp has switched the audio button on, and a website can&apos;t send messages
            for you. The extension does it from WhatsApp Web. It is unofficial: WhatsApp doesn&apos;t
            approve tools like it, and it can stop working when WhatsApp Web changes. The .webp
            file, sticker packs and sticker apps stay silent.
          </p>
          <p className="mt-2 text-xs leading-5 text-muted">
            Does your WhatsApp show an audio button at the top of its sticker maker? Then you can
            skip the extension: make the <strong>clip with sound</strong> under the finished sticker,
            save it to your phone, pick it in WhatsApp&apos;s sticker maker and keep the original
            audio.
          </p>
          <p className="mt-2 text-xs leading-5 text-muted">
            Need a sound? Besides the Myinstants search in the editor, free sounds are at{" "}
            <SoundSite href="https://pixabay.com/sound-effects/">Pixabay</SoundSite>,{" "}
            <SoundSite href="https://mixkit.co/free-sound-effects/">Mixkit</SoundSite> and{" "}
            <SoundSite href="https://freesound.org/">Freesound</SoundSite>. Download the file there,
            then add it with <strong>Audio file</strong>. Check each sound&apos;s licence before
            you share it.
          </p>
        </Route>

        <Route
          icon={<Package className="size-5" aria-hidden />}
          title="As a pack, with the Sticker Maker app"
          summary="Best quality: your sticker is added exactly as made. Needs at least 3 stickers."
        >
          <ol className="space-y-2.5">
            <Step number={1}>
              Make at least three stickers and tap <strong>Add to pack</strong> on each one. A pack
              must be all animated or all still.
            </Step>
            <Step number={2}>
              On your phone, tap <strong>Sticker Maker file (.wastickers)</strong> in the pack
              section. Made the pack on a computer? Send that file to your phone first.
            </Step>
            <Step number={3}>
              Install <strong>Sticker Maker</strong> (Android) or <strong>Sticker Maker Studio</strong>{" "}
              (iPhone), then open the downloaded file with it: tap the file and choose the app, or
              use Share and pick the app.
            </Step>
            <Step number={4}>
              Tap <strong>Add to WhatsApp</strong>. The pack appears in WhatsApp&apos;s sticker
              picker.
            </Step>
          </ol>
          <p className="mt-3 text-xs text-muted">
            Prefer another sticker app? Use <strong>Download pack (.zip)</strong> and import the
            .webp files it contains.
          </p>
        </Route>

        <Route
          icon={<Smartphone className="size-5" aria-hidden />}
          title="With WhatsApp's own sticker maker"
          summary="No extra app. Works for clips up to about 5 seconds; WhatsApp re-compresses them."
        >
          <ol className="space-y-2.5">
            <Step number={1}>
              On your phone, tap <strong>Make video for phone gallery</strong> under the finished
              sticker and save it. On iPhone choose Save or share, then <strong>Save Video</strong>.
            </Step>
            <Step number={2}>
              In WhatsApp, open any chat, tap the sticker icon, then <strong>Create</strong>, and
              pick the saved clip from your gallery. If the video isn&apos;t offered there, go back
              and make the GIF instead.
            </Step>
            <Step number={3}>
              Adjust it if you like and send. Tap the sticker in the chat and choose{" "}
              <strong>Add to Favorites</strong> to keep it.
            </Step>
          </ol>
          <p className="mt-3 text-xs text-muted">
            WhatsApp has been rolling this feature out since mid-2025, so it may not be on your phone
            yet, and it converts the clip itself, so the result is less sharp than a pack sticker.
          </p>
        </Route>

        <Route
          icon={<Info className="size-5" aria-hidden />}
          title="Good to know"
          summary="What doesn't work, and the limits WhatsApp enforces."
        >
          <ul className="list-disc space-y-2 pl-5 text-sm leading-6 text-fg">
            <li>
              Sending the .webp file in a chat does not make it a sticker. WhatsApp Web, WhatsApp
              Desktop and the phone&apos;s share sheet all turn it into an ordinary still photo.
            </li>
            <li>
              Stickers you make are saved on this device under <strong>Recent stickers</strong>,
              with their source, sound and settings, so you can reopen and change them. Nothing is
              uploaded, and clearing the browser&apos;s site data removes them.
            </li>
            <li>
              Stickers must be exactly 512×512 pixels. Animated stickers can be up to 500 KB and 10
              seconds long; still stickers up to 100 KB. Stickify checks all of this for you.
            </li>
            <li>
              Shorter clips look better. Everything has to fit in 500 KB, so a 3-second sticker can
              keep far more detail than a 10-second one.
            </li>
            <li>
              A clip that is too long or busy to fit is not turned away. It is compressed harder
              and, if that isn&apos;t enough, gets fewer frames per second, and the finished
              sticker says so. For a sharper, smoother one, trim the clip shorter or zoom the
              picture out.
            </li>
            <li>
              To choose what the sticker shows, pick <strong>Crop to square</strong> or move the{" "}
              <strong>Zoom</strong> slider, then drag the preview. Zooming out makes the picture
              smaller on the sticker.
            </li>
            <li>
              Your files are converted in your browser and never uploaded. Only a link you paste is
              sent to the server, to find the GIF or video behind it.
              {gifSearchEnabled
                ? " What you type into the GIF search goes from your browser to GIPHY, and the GIFs come straight from GIPHY."
                : null}
            </li>
          </ul>
        </Route>
      </div>
    </section>
  );
}
