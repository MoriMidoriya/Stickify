"use client";

import {
  ChevronDown,
  FileAudio,
  Headphones,
  Info,
  Loader2,
  Mic,
  Music2,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Square,
  Trash2,
  Volume2,
  X,
} from "lucide-react";
import { useId, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { UserError } from "@/lib/client/api";
import { formatSeconds, formatTimecode } from "@/lib/client/files";
import { downloadSound } from "@/lib/client/sounds";
import type { StickerProject } from "@/lib/project/types";
import {
  MAX_FADE_SECONDS,
  MAX_GAIN,
  MIN_SOUND_SECONDS,
  WHATSAPP_SOUND_SECONDS,
  clampLayer,
  exceedsWhatsApp,
  fitFades,
  followsPicture,
  layerLength,
  maxLayerLength,
  resolveLayer,
  type PictureSpan,
} from "@/lib/sound/timeline";
import type { SoundClip, SoundClipOrigin, SoundCredit, SoundLayer } from "@/lib/sound/types";
import { LIBRARY_NAME, type LibrarySound } from "@/lib/shared/sounds";
import { TrimSlider } from "../TrimSlider";
import { Button, FieldLabel, ProgressBar, Slider, Switch, cx } from "../ui";
import type { LayerPatch } from "../useStickerProject";
import { SoundLibrary } from "./SoundLibrary";
import type { RecorderPhase } from "./useVoiceRecorder";

interface SoundPanelProps {
  project: StickerProject;
  /** Waveform of the video's own sound; null while it is being read or when there is none. */
  ownSoundPeaks: Float32Array | null;
  /** How long the sticker's sound runs, in seconds (0 when it has none). */
  length: number;
  /** Seconds into the sticker the preview is at, kept up to date by the preview; null while nothing moves. */
  clock: { current: number | null };
  /** The sound that is playing on its own in the preview, if any. */
  solo: string | null;
  onSolo: (id: string | null) => void;
  /** Longest recording allowed, in seconds. */
  recordSeconds: number;
  disabled: boolean;
  addingSound: boolean;
  /** Whether Myinstants search is switched on for this site. */
  libraryEnabled: boolean;
  recorder: {
    phase: RecorderPhase;
    start: () => void;
    stop: () => void;
    cancel: () => void;
  };
  onLayer: (id: string, patch: LayerPatch) => void;
  onRemoveLayer: (id: string) => void;
  onEvenLoudness: (value: boolean) => void;
  onAddSound: (blob: Blob, name: string, origin: SoundClipOrigin, credit?: SoundCredit) => Promise<boolean>;
}

const AUDIO_FILES = "audio/*,.mp3,.m4a,.aac,.wav,.ogg,.oga,.opus,.flac,.weba";

const ORIGIN_LABELS: Record<SoundClipOrigin, string> = {
  recording: "Voice recording",
  file: "Audio file",
  library: `From ${LIBRARY_NAME}`,
};

function percent(gain: number): string {
  return `${Math.round(gain * 100)}%`;
}

function pictureSpanOf(project: StickerProject): PictureSpan {
  return project.animated
    ? { animated: true, start: project.picture.start, end: project.picture.end }
    : { animated: false, start: 0, end: 0 };
}

/** When and where a sound plays: the part of it in use, and the moment it starts. */
type TimingPatch = Pick<LayerPatch, "trimStart" | "trimEnd" | "offset">;

/** How a sound is heard in the preview right now. */
interface Listening {
  /** Seconds into the sticker the preview is at; null while nothing moves. */
  clock: { current: number | null };
  /** How long the sticker's sound runs, in seconds. */
  total: number;
  /** The one sound playing on its own in the preview, if any. */
  solo: string | null;
  /** Whether there is more than one sound, so that one can be picked out. */
  canSolo: boolean;
  onSolo: (id: string | null) => void;
}

/** A sound's settings in a few words, shown while its controls are folded away. */
function summarise(layer: SoundLayer, animated: boolean): string {
  const fades = fitFades(layer.fadeIn, layer.fadeOut, layerLength(layer));
  const parts = [`${formatTimecode(layer.trimStart)} to ${formatTimecode(layer.trimEnd)}`];
  if (animated && layer.offset > 0) parts.push(`starts at ${formatSeconds(layer.offset)}`);
  if (Math.abs(layer.gain - 1) > 0.001) parts.push(`volume ${percent(layer.gain)}`);
  if (fades.fadeIn > 0 && fades.fadeOut > 0) parts.push("fades in and out");
  else if (fades.fadeIn > 0) parts.push("fades in");
  else if (fades.fadeOut > 0) parts.push("fades out");
  return parts.join(" · ");
}

/**
 * The controls every sound has: which part of it is used, when it starts,
 * how loud it is and how it fades. Shared by the video's own sound and the
 * added sound.
 */
function LayerControls({
  layer,
  duration,
  peaks,
  project,
  disabled,
  partLabel,
  sliderLabel,
  playhead,
  onTiming,
  onLayer,
}: {
  /** The layer as it plays (already resolved against the picture). */
  layer: SoundLayer;
  /** Length of the whole sound, in seconds. */
  duration: number;
  peaks: Float32Array;
  project: StickerProject;
  disabled: boolean;
  partLabel: string;
  /** Names the trim handles for screen readers. */
  sliderLabel: string;
  /** The moment of the sound that is playing right now, for the line on the waveform. */
  playhead: () => number | null;
  onTiming: (patch: TimingPatch) => void;
  onLayer: (patch: LayerPatch) => void;
}) {
  const longest = maxLayerLength(pictureSpanOf(project));
  const length = layerLength(layer);
  // How late the sound could start and still be heard before the sticker loops.
  const latestStart = project.animated ? Math.max(0, longest - MIN_SOUND_SECONDS) : 0;
  const fadeRoom = Math.min(MAX_FADE_SECONDS, length);
  // A fade longer than the selection is played shorter, but remembered at full length.
  const fades = fitFades(layer.fadeIn, layer.fadeOut, length);

  return (
    <>
      <div>
        <p className="mb-1 flex items-baseline justify-between gap-3 text-xs">
          <span className="font-medium text-fg">{partLabel}</span>
          <span className="text-muted">up to {formatSeconds(Math.min(longest, duration))}</span>
        </p>
        <TrimSlider
          label={sliderLabel}
          peaks={peaks}
          playhead={playhead}
          duration={duration}
          start={layer.trimStart}
          end={layer.trimEnd}
          minSpan={Math.min(MIN_SOUND_SECONDS, duration)}
          maxSpan={longest}
          comfortableSpan={WHATSAPP_SOUND_SECONDS}
          disabled={disabled}
          onChange={(trimStart, trimEnd) => onTiming({ trimStart, trimEnd })}
        />
      </div>

      {project.animated && latestStart > 0 ? (
        <Slider
          label="Starts at"
          value={Math.min(layer.offset, latestStart)}
          min={0}
          max={latestStart}
          step={0.05}
          display={layer.offset > 0 ? `${formatSeconds(layer.offset)} into the sticker` : "the beginning"}
          disabled={disabled}
          onChange={(offset) => onTiming({ offset })}
        />
      ) : null}

      <Slider
        label="Volume"
        value={layer.gain}
        min={0}
        max={MAX_GAIN}
        step={0.05}
        display={percent(layer.gain)}
        disabled={disabled}
        onChange={(gain) => onLayer({ gain })}
      />

      <div className="grid gap-3 sm:grid-cols-2">
        <Slider
          label="Fade in"
          value={fades.fadeIn}
          min={0}
          max={fadeRoom}
          step={0.05}
          display={fades.fadeIn > 0 ? formatSeconds(fades.fadeIn) : "off"}
          disabled={disabled || fadeRoom <= 0}
          onChange={(fadeIn) => onLayer({ fadeIn, fadeOut: Math.min(layer.fadeOut, length - fadeIn) })}
        />
        <Slider
          label="Fade out"
          value={fades.fadeOut}
          min={0}
          max={fadeRoom}
          step={0.05}
          display={fades.fadeOut > 0 ? formatSeconds(fades.fadeOut) : "off"}
          disabled={disabled || fadeRoom <= 0}
          onChange={(fadeOut) => onLayer({ fadeOut, fadeIn: Math.min(layer.fadeIn, length - fadeOut) })}
        />
      </div>
    </>
  );
}

const iconButton =
  "inline-flex size-9 shrink-0 items-center justify-center rounded-lg transition-colors disabled:opacity-50";

/**
 * One sound of the sticker: who it is, its on/off switch, a one-line summary
 * of its settings and, behind "Adjust", the controls themselves. Folded away
 * they keep the panel short, which matters most on a phone.
 */
function SoundCard({
  icon,
  title,
  subtitle,
  note,
  layer,
  duration,
  peaks,
  project,
  disabled,
  startOpen,
  switchLabel,
  partLabel,
  sliderLabel,
  listening,
  onTiming,
  onLayer,
  onRemove,
}: {
  icon: ReactNode;
  title: string;
  subtitle: ReactNode;
  /** Added after the summary of the settings. */
  note?: ReactNode;
  /** The layer as it plays (already resolved against the picture). */
  layer: SoundLayer;
  duration: number;
  peaks: Float32Array;
  project: StickerProject;
  disabled: boolean;
  /** Whether the controls are showing when the card first appears. */
  startOpen: boolean;
  switchLabel: string;
  partLabel: string;
  sliderLabel: string;
  listening: Listening;
  onTiming: (patch: TimingPatch) => void;
  onLayer: (patch: LayerPatch) => void;
  onRemove?: () => void;
}) {
  const [open, setOpen] = useState(startOpen);
  const controlsId = useId();
  const { clock, total, solo } = listening;
  const alone = solo === layer.id;
  // Not heard in the preview: switched off, or another sound is playing on its own.
  const silent = layer.muted || (solo !== null && !alone);

  /** Where in this sound the preview is right now. */
  function playhead(): number | null {
    const now = clock.current;
    if (now === null || silent) return null;
    const into = now - layer.offset;
    const heard = Math.min(layerLength(layer), total - layer.offset);
    return into >= 0 && into <= heard ? layer.trimStart + into : null;
  }

  return (
    <div className="space-y-3 rounded-lg border border-line bg-surface p-3">
      <div className="flex items-center gap-2">
        {/* Dropped on the narrowest phones, where the name needs the room. */}
        <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent max-[25rem]:hidden">
          {icon}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-fg" title={title}>
            {title}
          </p>
          <p className="text-xs text-muted">{subtitle}</p>
        </div>
        {listening.canSolo && !layer.muted ? (
          <button
            type="button"
            onClick={() => listening.onSolo(alone ? null : layer.id)}
            disabled={disabled}
            aria-pressed={alone}
            aria-label={`Listen to ${title} on its own`}
            title={alone ? "Play every sound again" : "Listen to this sound on its own"}
            className={cx(
              iconButton,
              alone ? "bg-accent text-accent-fg" : "text-muted hover:bg-surface-2 hover:text-fg",
            )}
          >
            <Headphones className="size-4" aria-hidden />
          </button>
        ) : null}
        <Switch checked={!layer.muted} label={switchLabel} disabled={disabled} onChange={(on) => onLayer({ muted: !on })} />
        {onRemove ? (
          <button
            type="button"
            onClick={onRemove}
            disabled={disabled}
            aria-label="Remove this sound"
            title="Remove this sound"
            className={cx(iconButton, "text-muted hover:bg-danger-soft hover:text-danger")}
          >
            <Trash2 className="size-4" aria-hidden />
          </button>
        ) : null}
      </div>

      {!layer.muted ? (
        <>
          <div className="flex items-center justify-between gap-3">
            <p className="min-w-0 text-xs leading-5 text-muted">
              {summarise(layer, project.animated)}
              {note ? <> · {note}</> : null}
            </p>
            <button
              type="button"
              onClick={() => setOpen((value) => !value)}
              aria-expanded={open}
              aria-controls={controlsId}
              className="inline-flex min-h-8 shrink-0 items-center gap-1 rounded-lg border border-line bg-surface px-2.5 text-xs font-medium text-fg transition-colors hover:bg-surface-2"
            >
              <SlidersHorizontal className="size-3.5" aria-hidden />
              {open ? "Done" : "Adjust"}
              <ChevronDown className={cx("size-3.5 transition-transform", open && "rotate-180")} aria-hidden />
            </button>
          </div>
          {open ? (
            <div id={controlsId} className="space-y-3">
              <LayerControls
                layer={layer}
                duration={duration}
                peaks={peaks}
                project={project}
                disabled={disabled}
                partLabel={partLabel}
                sliderLabel={sliderLabel}
                playhead={playhead}
                onTiming={onTiming}
                onLayer={onLayer}
              />
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

/** Shown until the video's waveform has been read: a flat line of the same size. */
const FLAT_PEAKS = new Float32Array(240);

/**
 * The video's own sound. It follows the picture trim until its part or its
 * starting moment is changed here; from then on it stays where it was put.
 */
function OwnSoundEditor({
  layer,
  peaks,
  project,
  disabled,
  listening,
  onLayer,
}: {
  layer: SoundLayer;
  peaks: Float32Array | null;
  project: StickerProject;
  disabled: boolean;
  listening: Listening;
  onLayer: (patch: LayerPatch) => void;
}) {
  const span = pictureSpanOf(project);
  const duration = project.ownSoundSeconds;
  const following = followsPicture(layer);
  // What plays right now, kept inside the sound itself: exactly what a first change starts from.
  const shown = following
    ? { ...clampLayer({ ...resolveLayer(layer, span), custom: true }, duration, span), custom: false }
    : layer;

  return (
    <SoundCard
      icon={<Volume2 className="size-4" aria-hidden />}
      title="The video's own sound"
      subtitle={`${following ? "Follows the trim above" : "Set by hand"} · ${formatSeconds(duration)}`}
      note={
        following ? null : (
          <button
            type="button"
            onClick={() => onLayer({ custom: false })}
            disabled={disabled}
            title="Play the part of the sound that belongs to the picture again"
            className="inline-flex items-center gap-1 font-medium text-accent underline-offset-2 hover:underline disabled:opacity-50"
          >
            <RotateCcw className="size-3" aria-hidden />
            Match the picture again
          </button>
        )
      }
      layer={shown}
      duration={duration}
      peaks={peaks ?? FLAT_PEAKS}
      project={project}
      disabled={disabled}
      // Left alone it simply goes with the picture, so its controls start folded away.
      startOpen={!following}
      switchLabel="Keep the video's own sound"
      partLabel="Part of the video's sound to use"
      sliderLabel="Video sound"
      listening={listening}
      // The first change to its part or timing cuts it loose from the picture trim.
      onTiming={(patch) =>
        onLayer({
          custom: true,
          trimStart: shown.trimStart,
          trimEnd: shown.trimEnd,
          offset: shown.offset,
          ...patch,
        })
      }
      onLayer={onLayer}
    />
  );
}

/** Trim, placement, volume and fades of the added sound. */
function ClipEditor({
  clip,
  layer,
  project,
  disabled,
  listening,
  onLayer,
  onRemove,
}: {
  clip: SoundClip;
  layer: SoundLayer;
  project: StickerProject;
  disabled: boolean;
  listening: Listening;
  onLayer: (patch: LayerPatch) => void;
  onRemove: () => void;
}) {
  const Icon = clip.origin === "recording" ? Mic : clip.origin === "library" ? Music2 : FileAudio;

  return (
    <SoundCard
      icon={<Icon className="size-4" aria-hidden />}
      title={clip.name}
      subtitle={
        <>
          {clip.credit ? (
            <>
              From{" "}
              <a
                href={clip.credit.pageUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="underline underline-offset-2 hover:text-fg"
              >
                {LIBRARY_NAME}
              </a>
            </>
          ) : (
            ORIGIN_LABELS[clip.origin]
          )}{" "}
          · {formatSeconds(clip.duration)}
        </>
      }
      layer={layer}
      duration={clip.duration}
      peaks={clip.peaks}
      project={project}
      disabled={disabled}
      // A sound that was just added usually needs trimming, so its controls start open.
      startOpen
      switchLabel="Play this sound"
      partLabel="Part of the sound to use"
      sliderLabel="Sound"
      listening={listening}
      onTiming={onLayer}
      onLayer={onLayer}
      onRemove={onRemove}
    />
  );
}

/** What is shown in place of the "add a sound" buttons while a recording is being made. */
function RecorderBox({
  phase,
  maxSeconds,
  onStop,
  onCancel,
}: {
  phase: RecorderPhase;
  maxSeconds: number;
  onStop: () => void;
  onCancel: () => void;
}) {
  const cancelButton = (
    <Button size="sm" variant="ghost" onClick={onCancel} icon={<X className="size-4" aria-hidden />}>
      Cancel
    </Button>
  );

  return (
    <div className="rounded-lg border border-line bg-surface p-3" aria-live="polite">
      {phase.kind === "asking" ? (
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm text-fg">Allow the microphone when your browser asks.</p>
          {cancelButton}
        </div>
      ) : null}

      {phase.kind === "countdown" ? (
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="inline-flex size-11 items-center justify-center rounded-full bg-accent-soft text-xl font-semibold tabular-nums text-accent">
              {phase.left}
            </span>
            <p className="text-sm text-fg">Get ready. The sticker restarts when recording begins.</p>
          </div>
          {cancelButton}
        </div>
      ) : null}

      {phase.kind === "recording" ? (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-3">
            <p className="flex items-center gap-2 text-sm font-medium text-fg">
              <span className="relative inline-flex size-2.5">
                <span className="absolute inline-flex size-full animate-ping rounded-full bg-danger opacity-60" />
                <span className="relative inline-flex size-2.5 rounded-full bg-danger" />
              </span>
              Recording
            </p>
            <span className="text-xs tabular-nums text-muted">
              {formatSeconds(Math.min(phase.elapsed, maxSeconds))} / {formatSeconds(maxSeconds)}
            </span>
          </div>
          <ProgressBar fraction={Math.min(1, phase.elapsed / maxSeconds)} label="Recording progress" />
          <div className="flex items-center gap-2" aria-hidden>
            <Mic className="size-3.5 shrink-0 text-muted" />
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-2">
              <div
                className="h-full rounded-full bg-accent transition-[width] duration-75"
                style={{ width: `${Math.round(Math.min(1, phase.level * 1.6) * 100)}%` }}
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            {cancelButton}
            <Button size="sm" variant="primary" onClick={onStop} icon={<Square className="size-3.5" aria-hidden />}>
              Stop
            </Button>
          </div>
        </div>
      ) : null}

      {phase.kind === "saving" ? (
        <p className="flex items-center gap-2 text-sm text-fg">
          <Loader2 className="size-4 animate-spin" aria-hidden />
          Adding your recording…
        </p>
      ) : null}
    </div>
  );
}

/**
 * The sticker's sound: the video's own audio, plus one added sound (a voice
 * recording, an audio file, or a sound from the library).
 */
export function SoundPanel({
  project,
  ownSoundPeaks,
  length,
  clock,
  solo,
  onSolo,
  recordSeconds,
  disabled,
  addingSound,
  libraryEnabled,
  recorder,
  onLayer,
  onRemoveLayer,
  onEvenLoudness,
  onAddSound,
}: SoundPanelProps) {
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [addingSlug, setAddingSlug] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const original = project.sound.layers.find((layer) => layer.source === "original");
  const clipLayer = project.sound.layers.find((layer) => layer.source === "clip");
  const clip = clipLayer ? project.clips.find((item) => item.id === clipLayer.clipId) : undefined;
  const audible = project.sound.layers.some((layer) => !layer.muted && layer.gain > 0);
  const recording = recorder.phase.kind !== "idle";
  const busy = disabled || addingSound || recording;
  const hearable = project.sound.layers.filter((layer) => !layer.muted && layer.gain > 0).length;
  const listening: Listening = { clock, total: length, solo, canSolo: hearable > 1, onSolo };

  async function addFile(file: File) {
    if (await onAddSound(file, file.name.replace(/\.[a-z0-9]{2,5}$/i, "") || "Audio file", "file")) {
      toast.success("Sound added.");
    }
  }

  async function addLibrarySound(item: LibrarySound) {
    setAddingSlug(item.slug);
    try {
      const blob = await downloadSound(item);
      const added = await onAddSound(blob, item.name, "library", {
        provider: "myinstants",
        name: item.name,
        pageUrl: item.pageUrl,
      });
      if (added) {
        setLibraryOpen(false);
        toast.success(`Added “${item.name}”.`);
      }
    } catch (error) {
      toast.error(error instanceof UserError ? error.message : "Couldn't add that sound. Please try again.");
    } finally {
      setAddingSlug(null);
    }
  }

  return (
    <div>
      <FieldLabel hint={audible && length > 0 ? `${formatSeconds(length)} of sound` : "optional"}>
        Sound
      </FieldLabel>
      <div className="space-y-3 rounded-xl border border-line bg-surface-2/40 p-3">
        {original ? (
          <OwnSoundEditor
            layer={original}
            peaks={ownSoundPeaks}
            project={project}
            disabled={disabled || recording}
            listening={listening}
            onLayer={(patch) => onLayer(original.id, patch)}
          />
        ) : null}

        {clipLayer && clip ? (
          <ClipEditor
            clip={clip}
            layer={clipLayer}
            project={project}
            disabled={disabled || recording}
            listening={listening}
            onLayer={(patch) => onLayer(clipLayer.id, patch)}
            onRemove={() => onRemoveLayer(clipLayer.id)}
          />
        ) : null}

        {solo !== null ? (
          <p className="flex items-center gap-2 rounded-lg bg-accent-soft px-3 py-2 text-xs text-accent">
            <Headphones className="size-3.5 shrink-0" aria-hidden />
            <span className="min-w-0 flex-1">
              You&apos;re hearing one sound on its own. The sticker still gets both.
            </span>
            <button
              type="button"
              onClick={() => onSolo(null)}
              className="shrink-0 font-medium underline underline-offset-2"
            >
              Play both
            </button>
          </p>
        ) : null}

        {recording ? (
          <RecorderBox
            phase={recorder.phase}
            maxSeconds={recordSeconds}
            onStop={recorder.stop}
            onCancel={recorder.cancel}
          />
        ) : (
          <div>
            <p className="mb-2 text-xs font-medium text-muted">
              {clip ? "Replace it with another sound" : original ? "Add a sound on top" : "Add a sound"}
            </p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <Button size="sm" disabled={busy} onClick={recorder.start} icon={<Mic className="size-4" aria-hidden />}>
                Record voice
              </Button>
              <Button
                size="sm"
                disabled={busy}
                onClick={() => fileInput.current?.click()}
                icon={
                  addingSound && addingSlug === null ? (
                    <Loader2 className="size-4 animate-spin" aria-hidden />
                  ) : (
                    <FileAudio className="size-4" aria-hidden />
                  )
                }
              >
                Audio file
              </Button>
              <Button
                size="sm"
                disabled={busy}
                aria-expanded={libraryOpen}
                onClick={() => setLibraryOpen((open) => !open)}
                icon={<Search className="size-4" aria-hidden />}
              >
                Find a sound
              </Button>
            </div>
            <input
              ref={fileInput}
              type="file"
              accept={AUDIO_FILES}
              className="sr-only"
              tabIndex={-1}
              aria-label="Choose an audio file"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void addFile(file);
                event.target.value = "";
              }}
            />
          </div>
        )}

        {libraryOpen && !recording ? (
          <SoundLibrary
            searchEnabled={libraryEnabled}
            disabled={busy}
            adding={addingSlug}
            onUse={(item) => void addLibrarySound(item)}
            onClose={() => setLibraryOpen(false)}
          />
        ) : null}

        {audible ? (
          <label className="flex cursor-pointer items-start gap-2.5 text-sm text-fg">
            <input
              type="checkbox"
              checked={project.sound.evenLoudness}
              disabled={disabled}
              onChange={(event) => onEvenLoudness(event.target.checked)}
              className="mt-0.5 size-4 accent-accent"
            />
            <span>
              Even out loudness
              <span className="block text-xs text-muted">
                Brings a quiet recording or a blaring clip to a comfortable level.
              </span>
            </span>
          </label>
        ) : null}

        {audible && exceedsWhatsApp(length) ? (
          <p className="rounded-lg bg-warn-soft px-3 py-2 text-xs text-warn">
            WhatsApp&apos;s sticker maker keeps only about {WHATSAPP_SOUND_SECONDS} seconds, so the clip
            you make for it will stop there. Keep the important part of the sound in the first{" "}
            {WHATSAPP_SOUND_SECONDS} seconds.
          </p>
        ) : null}

        <p className="flex gap-2 text-xs leading-5 text-muted">
          <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span>
            After creating the sticker you can send it with its sound from WhatsApp Web, or save it
            as a clip for WhatsApp&apos;s own sticker maker. Pack files can&apos;t carry sound.
          </span>
        </p>
      </div>
    </div>
  );
}
