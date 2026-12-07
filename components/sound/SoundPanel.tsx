"use client";

import { FileAudio, Info, Loader2, Mic, Music2, Search, Square, Trash2, Volume2, X } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { UserError } from "@/lib/client/api";
import { formatSeconds } from "@/lib/client/files";
import { downloadSound } from "@/lib/client/sounds";
import type { StickerProject } from "@/lib/project/types";
import {
  MAX_FADE_SECONDS,
  MAX_GAIN,
  MIN_SOUND_SECONDS,
  WHATSAPP_SOUND_SECONDS,
  exceedsWhatsApp,
  layerLength,
  maxLayerLength,
} from "@/lib/sound/timeline";
import type { SoundClip, SoundClipOrigin, SoundCredit, SoundLayer } from "@/lib/sound/types";
import { LIBRARY_NAME, type LibrarySound } from "@/lib/shared/sounds";
import { TrimSlider } from "../TrimSlider";
import { Button, FieldLabel, ProgressBar, cx } from "../ui";
import type { LayerPatch } from "../useStickerProject";
import { SoundLibrary } from "./SoundLibrary";
import type { RecorderPhase } from "./useVoiceRecorder";

interface SoundPanelProps {
  project: StickerProject;
  /** How long the sticker's sound runs, in seconds (0 when it has none). */
  length: number;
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

function Switch({
  checked,
  label,
  disabled,
  onChange,
}: {
  checked: boolean;
  label: string;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cx(
        "relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-50",
        checked ? "bg-accent" : "bg-line",
      )}
    >
      <span
        className={cx(
          "inline-block size-5 rounded-full bg-white shadow transition-transform",
          checked ? "translate-x-6" : "translate-x-1",
        )}
      />
    </button>
  );
}

function Slider({
  label,
  value,
  min,
  max,
  step,
  display,
  disabled,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  display: string;
  disabled?: boolean;
  onChange: (value: number) => void;
}) {
  return (
    <label className="block">
      <span className="flex items-baseline justify-between gap-3 text-xs">
        <span className="font-medium text-fg">{label}</span>
        <span className="tabular-nums text-muted">{display}</span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(Number(event.target.value))}
        className="mt-1 h-6 w-full accent-accent disabled:opacity-50"
      />
    </label>
  );
}

function percent(gain: number): string {
  return `${Math.round(gain * 100)}%`;
}

/** Trim, placement, volume and fades of the added sound. */
function ClipEditor({
  clip,
  layer,
  project,
  disabled,
  onLayer,
  onRemove,
}: {
  clip: SoundClip;
  layer: SoundLayer;
  project: StickerProject;
  disabled: boolean;
  onLayer: (patch: LayerPatch) => void;
  onRemove: () => void;
}) {
  const span = project.animated
    ? { animated: true, start: project.picture.start, end: project.picture.end }
    : { animated: false, start: 0, end: 0 };
  const longest = maxLayerLength(span);
  const length = layerLength(layer);
  // How late the sound could start and still be heard before the sticker loops.
  const latestStart = project.animated ? Math.max(0, longest - MIN_SOUND_SECONDS) : 0;
  const fadeRoom = Math.min(MAX_FADE_SECONDS, length);
  const Icon = clip.origin === "recording" ? Mic : clip.origin === "library" ? Music2 : FileAudio;

  return (
    <div className="space-y-3 rounded-lg border border-line bg-surface p-3">
      <div className="flex items-center gap-2.5">
        <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent">
          <Icon className="size-4" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-fg" title={clip.name}>
            {clip.name}
          </p>
          <p className="truncate text-xs text-muted">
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
          </p>
        </div>
        <Switch
          checked={!layer.muted}
          label="Play this sound"
          disabled={disabled}
          onChange={(on) => onLayer({ muted: !on })}
        />
        <button
          type="button"
          onClick={onRemove}
          disabled={disabled}
          aria-label="Remove this sound"
          title="Remove this sound"
          className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg text-muted transition-colors hover:bg-danger-soft hover:text-danger disabled:opacity-50"
        >
          <Trash2 className="size-4" aria-hidden />
        </button>
      </div>

      <div>
        <p className="mb-1 flex items-baseline justify-between gap-3 text-xs">
          <span className="font-medium text-fg">Part of the sound to use</span>
          <span className="text-muted">
            up to {formatSeconds(Math.min(longest, clip.duration))}
          </span>
        </p>
        <TrimSlider
          label="Sound"
          peaks={clip.peaks}
          duration={clip.duration}
          start={layer.trimStart}
          end={layer.trimEnd}
          minSpan={Math.min(MIN_SOUND_SECONDS, clip.duration)}
          maxSpan={longest}
          comfortableSpan={WHATSAPP_SOUND_SECONDS}
          disabled={disabled}
          onChange={(trimStart, trimEnd) => onLayer({ trimStart, trimEnd })}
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
          onChange={(offset) => onLayer({ offset })}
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
          value={Math.min(layer.fadeIn, fadeRoom)}
          min={0}
          max={fadeRoom}
          step={0.05}
          display={layer.fadeIn > 0 ? formatSeconds(layer.fadeIn) : "off"}
          disabled={disabled || fadeRoom <= 0}
          onChange={(fadeIn) => onLayer({ fadeIn, fadeOut: Math.min(layer.fadeOut, length - fadeIn) })}
        />
        <Slider
          label="Fade out"
          value={Math.min(layer.fadeOut, fadeRoom)}
          min={0}
          max={fadeRoom}
          step={0.05}
          display={layer.fadeOut > 0 ? formatSeconds(layer.fadeOut) : "off"}
          disabled={disabled || fadeRoom <= 0}
          onChange={(fadeOut) => onLayer({ fadeOut, fadeIn: Math.min(layer.fadeIn, length - fadeOut) })}
        />
      </div>
    </div>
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
  length,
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
          <div className="space-y-2 rounded-lg border border-line bg-surface p-3">
            <div className="flex items-center gap-2.5">
              <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent">
                <Volume2 className="size-4" aria-hidden />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-fg">The video&apos;s own sound</p>
                <p className="text-xs text-muted">Follows the trim above</p>
              </div>
              <Switch
                checked={!original.muted}
                label="Keep the video's own sound"
                disabled={disabled}
                onChange={(on) => onLayer(original.id, { muted: !on })}
              />
            </div>
            {!original.muted ? (
              <Slider
                label="Volume"
                value={original.gain}
                min={0}
                max={MAX_GAIN}
                step={0.05}
                display={percent(original.gain)}
                disabled={disabled}
                onChange={(gain) => onLayer(original.id, { gain })}
              />
            ) : null}
          </div>
        ) : null}

        {clipLayer && clip ? (
          <ClipEditor
            clip={clip}
            layer={clipLayer}
            project={project}
            disabled={disabled || recording}
            onLayer={(patch) => onLayer(clipLayer.id, patch)}
            onRemove={() => onRemoveLayer(clipLayer.id)}
          />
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
            Sound travels in the clip you make after creating the sticker, which WhatsApp&apos;s own
            sticker maker turns into a sound sticker. Pack files can&apos;t carry sound yet.
          </span>
        </p>
      </div>
    </div>
  );
}
