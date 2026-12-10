/**
 * Plays a sticker's sound in the editor, in step with the picture.
 *
 * The picture is the clock. On every animation frame the editor reports how
 * far into its loop the picture is; when the sound has drifted from that (most
 * obviously when the loop restarts) it is started again from the right place.
 */

/** How far sound and picture may drift apart before the sound is re-aligned. */
const MAX_DRIFT_SECONDS = 0.15;
/** Never restart more often than this, or a stalling video would make the sound stutter. */
const MIN_RESTART_GAP_SECONDS = 0.12;
/** A picture that hasn't advanced for this long is treated as paused. */
const MAX_FROZEN_SECONDS = 0.3;

export class SoundPreview {
  private context: AudioContext | null = null;
  private mix: AudioBuffer | null = null;
  private player: AudioBufferSourceNode | null = null;
  /** Context time and mix position at which the current player was started. */
  private startedAt = 0;
  private startedFrom = 0;
  private lastRestart = -Infinity;
  private lastPosition = -1;
  private lastMoved = 0;
  private looping = false;
  private disposed = false;

  /** The sound to play; null for a silent sticker. */
  setMix(mix: AudioBuffer | null): void {
    if (mix === this.mix) return;
    this.mix = mix;
    this.halt();
  }

  /**
   * True when the browser won't let sound start without a tap (autoplay
   * rules). The speaker button shows this, and tapping it calls unlock().
   */
  get blocked(): boolean {
    return this.context !== null && this.context.state !== "running";
  }

  /** How many seconds into the sound playback is right now, or null while nothing plays. */
  get position(): number | null {
    const { context, player, mix } = this;
    if (!context || !player || !mix || !(mix.duration > 0)) return null;
    const at = context.currentTime - this.startedAt + this.startedFrom;
    return this.looping ? at % mix.duration : Math.min(at, mix.duration);
  }

  /** Call from a tap or click, which is what browsers require before playing sound. */
  unlock(): void {
    if (this.disposed) return;
    this.ensureContext()
      ?.resume()
      .catch(() => {});
  }

  /**
   * Keep the sound aligned with the picture. `position` is how many seconds
   * into its loop the picture is, or null when the picture doesn't move, in
   * which case the sound simply loops by itself.
   */
  sync(position: number | null, playing: boolean): void {
    const { mix } = this;
    if (this.disposed || !mix || !playing) {
      this.halt();
      return;
    }
    const context = this.ensureContext();
    if (!context) return;
    if (context.state !== "running") {
      // Allowed without a tap once the user has interacted with the page.
      context.resume().catch(() => {});
      this.halt();
      return;
    }

    if (position === null) {
      if (!this.player || !this.looping) this.start(context, mix, 0, true);
      return;
    }

    const now = context.currentTime;
    // A picture that has stopped moving (still buffering, or playback was
    // refused) must not keep restarting the sound from the same spot.
    if (position !== this.lastPosition) {
      this.lastPosition = position;
      this.lastMoved = now;
    } else if (now - this.lastMoved > MAX_FROZEN_SECONDS) {
      this.halt();
      return;
    }

    const heard = this.player && !this.looping ? now - this.startedAt + this.startedFrom : null;
    const aligned = heard !== null && Math.abs(heard - position) <= MAX_DRIFT_SECONDS;
    if (aligned || now - this.lastRestart < MIN_RESTART_GAP_SECONDS) return;
    if (position >= mix.duration) {
      this.halt();
      return;
    }
    this.start(context, mix, Math.max(0, position), false);
  }

  /** Stop the sound; the next sync() starts it again. */
  halt(): void {
    const { player } = this;
    if (!player) return;
    this.player = null;
    player.onended = null;
    try {
      player.stop();
    } catch {
      // Already stopped.
    }
    player.disconnect();
  }

  dispose(): void {
    this.disposed = true;
    this.halt();
    this.mix = null;
    this.context?.close().catch(() => {});
    this.context = null;
  }

  private ensureContext(): AudioContext | null {
    if (this.context) return this.context;
    try {
      this.context = new AudioContext({ latencyHint: "interactive" });
    } catch {
      this.context = null;
    }
    return this.context;
  }

  private start(context: AudioContext, mix: AudioBuffer, from: number, loop: boolean): void {
    this.halt();
    const player = context.createBufferSource();
    player.buffer = mix;
    player.loop = loop;
    player.connect(context.destination);
    player.start(0, Math.min(from, Math.max(0, mix.duration - 0.01)));
    this.player = player;
    this.looping = loop;
    this.startedAt = context.currentTime;
    this.startedFrom = from;
    this.lastRestart = context.currentTime;
  }
}
