"use client";

import { Crop, Move, RotateCcw, Scan, Sparkles, X } from "lucide-react";
import { useRef, useState } from "react";
import type { LoadedMedia } from "@/lib/media/loadMedia";
import { stickerStyle, type PictureSettings, type StickerProject } from "@/lib/project/types";
import { STILL_SOUND_MAX_SECONDS } from "@/lib/sound/timeline";
import type { SoundClipOrigin, SoundCredit } from "@/lib/sound/types";
import {
  MAX_CAPTION_SCALE,
  MAX_ZOOM,
  MIN_CAPTION_SCALE,
  MIN_ZOOM,
  clampFraming,
  cutOff,
  offsetLimits,
  type FitMode,
} from "@/lib/sticker/render";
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
import { useOwnSoundPeaks } from "./sound/useOwnSoundPeaks";
import { useSoundMix } from "./sound/useSoundMix";
import { useVoiceRecorder } from "./sound/useVoiceRecorder";
import { TrimSlider } from "./TrimSlider";
import { Button, FieldLabel, ProgressBar, Segmented, Slider, cx } from "./ui";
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
/** One step of the zoom slider, in doublings. */
const ZOOM_STEP = 0.02;

const captionInput =
  "h-11 w-full rounded-xl border border-line bg-surface px-3 text-sm text-fg placeholder:text-muted disabled:opacity-60";

const CAPTION_COLORS = [
  { value: "#ffffff", name: "White" },
  { value: "#ffe14d", name: "Yellow" },
  { value: "#ff4d4d", name: "Red" },
  { value: "#25d366", name: "Green" },
  { value: "#4da3ff", name: "Blue" },
  { value: "#ff7ad9", name: "Pink" },
  { value: "#000000", name: "Black" },
];

/** Where a caption sits between its own edge of the picture (0) and the middle (1). */
function shiftLabel(shift: number, edge: "top" | "bottom"): string {
  if (shift <= 0.001) return `at the ${edge}`;
  if (shift >= 0.999) return "in the middle";
  return `${Math.round(shift * 100)}% towards the middle`;
}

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
  const style = stickerStyle(settings, fontFamily);
  const span = settings.end - settings.start;
  const disabled = converting || locked;

  // Zoom and position, kept inside what this picture's shape allows.
  const framing = clampFraming(media.width, media.height, settings);
  const limits = offsetLimits(media.width, media.height, framing);
  const reframed = framing.zoom !== 1 || framing.offsetX !== 0 || framing.offsetY !== 0;
  const canMove = limits.x > 0.004 || limits.y > 0.004;
  // Whether some of the picture is cut off above or below: then dragging up and down picks what shows.
  const cutVertically = cutOff(media.width, media.height, framing).y;
  function reframe(patch: { zoom?: number; offsetX?: number; offsetY?: number }) {
    const next = clampFraming(media.width, media.height, { ...framing, ...patch });
    onChange({ zoom: next.zoom, offsetX: next.offsetX, offsetY: next.offsetY });
  }
  const captioned = settings.topText.trim() !== "" || settings.bottomText.trim() !== "";
  const customColor = !CAPTION_COLORS.some((color) => color.value === settings.captionColor);

  // One sound can be listened to on its own in the preview; the sticker always gets all of them.
  const [soloWanted, setSoloWanted] = useState<string | null>(null);
  const hearable = project.sound.layers.filter((layer) => !layer.muted && layer.gain > 0);
  const solo = hearable.length > 1 && hearable.some((layer) => layer.id === soloWanted) ? soloWanted : null;
  // Once it can't be heard alone any more (switched off, or the other sound is gone), it is over:
  // it must not come back by itself when that changes again.
  if (soloWanted !== null && solo === null) setSoloWanted(null);
  /** How many seconds into the sticker the preview is right now; null while nothing moves. */
  const clock = useRef<number | null>(null);

  const sound = useSoundMix(media, project, solo);
  const ownSoundPeaks = useOwnSoundPeaks(media);
  // A voice-over is recorded against one pass of the sticker; a still image has no length to match.
  const recordSeconds = isAnimated ? Math.max(0.5, span) : STILL_SOUND_MAX_SECONDS;
  const recorder = useVoiceRecorder({
    maxSeconds: recordSeconds,
    onStart: () => media.restartPreview(settings.start),
    onFinish: (recording) => onAddSound(recording, "Voice recording", "recording"),
  });

  return (
    // minmax(0, ...) at every width: a long file or sound name is cut short instead of widening the page.
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5 md:grid-cols-[minmax(0,19rem)_minmax(0,1fr)] md:gap-7">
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
          clock={clock}
          moveLimits={limits}
          keepSwipes={cutVertically}
          onMove={disabled ? undefined : (offsetX, offsetY) => reframe({ offsetX, offsetY })}
        />
        <p className="truncate px-1 text-xs text-muted" title={media.name}>
          {media.width}×{media.height}
          {isAnimated ? ` · ${formatSeconds(media.duration)}` : " · still image"} · {media.name}
        </p>
      </div>

      <div className="space-y-5">
        <div>
          <FieldLabel
            hint={
              reframed ? (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onChange({ zoom: 1, offsetX: 0, offsetY: 0 })}
                  className="inline-flex items-center gap-1 font-medium text-accent underline-offset-2 hover:underline disabled:opacity-50"
                >
                  <RotateCcw className="size-3" aria-hidden />
                  Reset zoom and position
                </button>
              ) : null
            }
          >
            Framing
          </FieldLabel>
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
          <div className="mt-3">
            <Slider
              label="Zoom"
              // A logarithmic scale: halving and doubling take the same travel.
              // Its ends are rounded to whole steps, so 100% (0) is a position the slider can rest on.
              value={Math.log2(framing.zoom)}
              min={Math.round(Math.log2(MIN_ZOOM) / ZOOM_STEP) * ZOOM_STEP}
              max={Math.round(Math.log2(MAX_ZOOM) / ZOOM_STEP) * ZOOM_STEP}
              step={ZOOM_STEP}
              display={`${Math.round(framing.zoom * 100)}%`}
              disabled={disabled}
              onChange={(value) => {
                const zoom = 2 ** value;
                // Easy to land exactly on 100%.
                reframe({ zoom: Math.abs(zoom - 1) < 0.03 ? 1 : Math.round(zoom * 100) / 100 });
              }}
            />
            <p className="mt-1 flex items-center gap-1.5 text-xs text-muted">
              <Move className="size-3.5 shrink-0" aria-hidden />
              {canMove
                ? "Drag the preview to move the picture."
                : "Zoom in or out, then drag the preview to move the picture."}
            </p>
          </div>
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
                500 KB, and a busy clip loses frames too. Shorter clips look sharper and smoother.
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

          {captioned ? (
            <div className="mt-3 space-y-3 rounded-xl border border-line bg-surface-2/40 p-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <Slider
                  label="Text size"
                  value={settings.captionScale}
                  min={MIN_CAPTION_SCALE}
                  max={MAX_CAPTION_SCALE}
                  step={0.05}
                  display={`${Math.round(settings.captionScale * 100)}%`}
                  disabled={disabled}
                  onChange={(captionScale) => onChange({ captionScale })}
                />
                <div>
                  <p className="text-xs font-medium text-fg">Text colour</p>
                  <div role="radiogroup" aria-label="Text colour" className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    {CAPTION_COLORS.map((color) => (
                      <button
                        key={color.value}
                        type="button"
                        role="radio"
                        aria-checked={settings.captionColor === color.value}
                        aria-label={color.name}
                        title={color.name}
                        disabled={disabled}
                        onClick={() => onChange({ captionColor: color.value })}
                        className={cx(
                          "size-7 rounded-full border transition-shadow disabled:opacity-50",
                          settings.captionColor === color.value
                            ? "border-fg ring-2 ring-accent ring-offset-2 ring-offset-surface"
                            : "border-line",
                        )}
                        style={{ backgroundColor: color.value }}
                      />
                    ))}
                    <label
                      title="Another colour"
                      className={cx(
                        "relative inline-flex size-7 cursor-pointer items-center justify-center overflow-hidden rounded-full border",
                        customColor
                          ? "border-fg ring-2 ring-accent ring-offset-2 ring-offset-surface"
                          : "border-line",
                      )}
                      style={{
                        background: customColor
                          ? settings.captionColor
                          : "conic-gradient(#ff4d4d, #ffe14d, #25d366, #4da3ff, #ff7ad9, #ff4d4d)",
                      }}
                    >
                      <span className="sr-only">Another text colour</span>
                      <input
                        type="color"
                        value={settings.captionColor}
                        disabled={disabled}
                        onChange={(event) => onChange({ captionColor: event.target.value })}
                        className="absolute inset-0 size-full cursor-pointer opacity-0"
                      />
                    </label>
                  </div>
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                {settings.topText.trim() ? (
                  <Slider
                    label="Top text position"
                    value={settings.topTextShift}
                    min={0}
                    max={1}
                    step={0.05}
                    display={shiftLabel(settings.topTextShift, "top")}
                    disabled={disabled}
                    onChange={(topTextShift) => onChange({ topTextShift })}
                  />
                ) : null}
                {settings.bottomText.trim() ? (
                  <Slider
                    label="Bottom text position"
                    // Both sliders run the same way: left is higher on the sticker, right is lower.
                    value={1 - settings.bottomTextShift}
                    min={0}
                    max={1}
                    step={0.05}
                    display={shiftLabel(settings.bottomTextShift, "bottom")}
                    disabled={disabled}
                    onChange={(value) => onChange({ bottomTextShift: Math.round((1 - value) * 100) / 100 })}
                  />
                ) : null}
              </div>
            </div>
          ) : null}
        </div>

        <SoundPanel
          project={project}
          ownSoundPeaks={ownSoundPeaks}
          clock={clock}
          solo={solo}
          onSolo={setSoloWanted}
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
