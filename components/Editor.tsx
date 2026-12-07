"use client";

import { Crop, Scan, Sparkles, X } from "lucide-react";
import type { LoadedMedia } from "@/lib/media/loadMedia";
import type { PictureSettings, StickerProject } from "@/lib/project/types";
import { STILL_SOUND_MAX_SECONDS } from "@/lib/sound/timeline";
import type { SoundClipOrigin, SoundCredit } from "@/lib/sound/types";
import type { FitMode, StickerStyle } from "@/lib/sticker/render";
import {
  DEFAULT_STICKER_SECONDS,
  FPS_OPTIONS,
  MAX_STICKER_SECONDS,
  type ConvertProgress,
  type FpsOption,
} from "@/lib/stickerConverter";
import { formatSeconds } from "@/lib/client/files";
import { ChatPreview } from "./ChatPreview";
import { SoundPanel } from "./sound/SoundPanel";
import { useSoundMix } from "./sound/useSoundMix";
import { useVoiceRecorder } from "./sound/useVoiceRecorder";
import { TrimSlider } from "./TrimSlider";
import { Button, FieldLabel, ProgressBar, Segmented } from "./ui";
import type { LayerPatch } from "./useStickerProject";

/** The picture half of a sticker's settings. */
export type EditorSettings = PictureSettings;

interface EditorProps {
  media: LoadedMedia;
  project: StickerProject;
  /** Font used for captions; must already be loaded. */
  fontFamily: string;
  converting: boolean;
  /** True while another export is using the media: controls and preview pause. */
  locked?: boolean;
  progress: ConvertProgress | null;
  /** True while an added sound is being opened. */
  addingSound: boolean;
  /** Whether Myinstants search is switched on for this site. */
  libraryEnabled: boolean;
  onChange: (patch: Partial<PictureSettings>) => void;
  onLayer: (id: string, patch: LayerPatch) => void;
  onRemoveLayer: (id: string) => void;
  onEvenLoudness: (value: boolean) => void;
  onAddSound: (blob: Blob, name: string, origin: SoundClipOrigin, credit?: SoundCredit) => Promise<boolean>;
  onConvert: () => void;
  onCancel: () => void;
}

const MIN_TRIM_SECONDS = 0.3;
const CAPTION_MAX_LENGTH = 60;

const captionInput =
  "h-11 w-full rounded-xl border border-line bg-surface px-3 text-sm text-fg placeholder:text-muted disabled:opacity-60";

export function Editor({
  media,
  project,
  fontFamily,
  converting,
  locked = false,
  progress,
  addingSound,
  libraryEnabled,
  onChange,
  onLayer,
  onRemoveLayer,
  onEvenLoudness,
  onAddSound,
  onConvert,
  onCancel,
}: EditorProps) {
  const settings = project.picture;
  const isAnimated = media.kind !== "still";
  const style: StickerStyle = {
    fit: settings.fit,
    topText: settings.topText,
    bottomText: settings.bottomText,
    fontFamily,
  };
  const span = settings.end - settings.start;
  const disabled = converting || locked;

  const sound = useSoundMix(media, project);
  // A voice-over is recorded against one pass of the sticker; a still image has no length to match.
  const recordSeconds = isAnimated ? Math.max(0.5, span) : STILL_SOUND_MAX_SECONDS;
  const recorder = useVoiceRecorder({
    maxSeconds: recordSeconds,
    onStart: () => media.restartPreview(settings.start),
    onFinish: (recording) => onAddSound(recording, "Voice recording", "recording"),
  });

  return (
    <div className="grid gap-5 md:grid-cols-[minmax(0,19rem)_minmax(0,1fr)] md:gap-7">
      {/* Phone-width preview: centred when the layout is a single wide column. */}
      <div className="mx-auto w-full max-w-sm space-y-2 md:max-w-none">
        <ChatPreview
          media={media}
          style={style}
          start={settings.start}
          end={settings.end}
          active={!disabled}
          sound={sound.mix}
          recording={recorder.active}
        />
        <p className="truncate px-1 text-xs text-muted" title={media.name}>
          {media.width}×{media.height}
          {isAnimated ? ` · ${formatSeconds(media.duration)}` : " · still image"} · {media.name}
        </p>
      </div>

      <div className="space-y-5">
        <div>
          <FieldLabel>Framing</FieldLabel>
          <Segmented<FitMode>
            label="Framing"
            value={settings.fit}
            disabled={disabled}
            onChange={(fit) => onChange({ fit })}
            options={[
              {
                value: "fit",
                title: "Show everything, with a transparent margin",
                label: (
                  <>
                    <Scan className="size-4" aria-hidden /> Fit with padding
                  </>
                ),
              },
              {
                value: "crop",
                title: "Fill the square, cropping the edges",
                label: (
                  <>
                    <Crop className="size-4" aria-hidden /> Crop to square
                  </>
                ),
              },
            ]}
          />
        </div>

        {isAnimated ? (
          <div>
            <FieldLabel hint={`up to ${MAX_STICKER_SECONDS}s`}>Trim</FieldLabel>
            <TrimSlider
              duration={media.duration}
              start={settings.start}
              end={settings.end}
              minSpan={Math.min(MIN_TRIM_SECONDS, media.duration)}
              maxSpan={MAX_STICKER_SECONDS}
              comfortableSpan={DEFAULT_STICKER_SECONDS}
              disabled={disabled || recorder.active}
              onChange={(start, end) => onChange({ start, end })}
            />
            {span > DEFAULT_STICKER_SECONDS + 0.01 ? (
              <p className="mt-2 text-xs text-warn">
                Over {DEFAULT_STICKER_SECONDS}s the picture has to be compressed harder to stay under
                500 KB. Shorter clips look sharper.
              </p>
            ) : null}
          </div>
        ) : null}

        {isAnimated ? (
          <div>
            <FieldLabel hint="lowered automatically if needed">Frame rate</FieldLabel>
            <Segmented<FpsOption>
              label="Frame rate"
              value={settings.fps}
              disabled={disabled}
              onChange={(fps) => onChange({ fps })}
              options={FPS_OPTIONS.map((fps) => ({ value: fps, label: `${fps} fps` }))}
            />
          </div>
        ) : null}

        <div>
          <FieldLabel hint="optional">Caption</FieldLabel>
          <div className="grid gap-2 sm:grid-cols-2">
            <input
              type="text"
              aria-label="Top text"
              placeholder="Top text"
              maxLength={CAPTION_MAX_LENGTH}
              value={settings.topText}
              disabled={disabled}
              onChange={(event) => onChange({ topText: event.target.value })}
              className={captionInput}
            />
            <input
              type="text"
              aria-label="Bottom text"
              placeholder="Bottom text"
              maxLength={CAPTION_MAX_LENGTH}
              value={settings.bottomText}
              disabled={disabled}
              onChange={(event) => onChange({ bottomText: event.target.value })}
              className={captionInput}
            />
          </div>
        </div>

        <SoundPanel
          project={project}
          length={sound.length}
          recordSeconds={recordSeconds}
          disabled={disabled}
          addingSound={addingSound}
          libraryEnabled={libraryEnabled}
          recorder={recorder}
          onLayer={onLayer}
          onRemoveLayer={onRemoveLayer}
          onEvenLoudness={onEvenLoudness}
          onAddSound={onAddSound}
        />

        {converting ? (
          <div className="rounded-xl border border-line bg-surface-2/60 p-4" aria-live="polite">
            <div className="mb-2 flex items-center justify-between gap-3">
              <span className="text-sm font-medium text-fg">{progress?.message ?? "Starting…"}</span>
              <span className="text-xs tabular-nums text-muted">
                {Math.round((progress?.fraction ?? 0) * 100)}%
              </span>
            </div>
            <ProgressBar fraction={progress?.fraction ?? 0} label="Conversion progress" />
            <div className="mt-3 flex justify-end">
              <Button size="sm" variant="ghost" onClick={onCancel} icon={<X className="size-4" aria-hidden />}>
                Cancel
              </Button>
            </div>
          </div>
        ) : (
          <Button
            variant="primary"
            size="lg"
            className="w-full"
            disabled={locked || recorder.active || addingSound}
            onClick={onConvert}
            icon={<Sparkles className="size-5" aria-hidden />}
          >
            Create sticker
          </Button>
        )}
      </div>
    </div>
  );
}
