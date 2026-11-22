import type { EncodeSettings, WorkerRequest, WorkerResponse } from "./encoderProtocol";

/**
 * A small pool of encoder workers.
 *
 * Frames are independent stills, so encoding parallelises perfectly: each
 * frame is handed to one worker (which keeps its pixels) and jobs are split by
 * who owns which frame.
 */

export interface EncodedFrame {
  size: number;
  /** Present only when the job asked for the encoded bytes. */
  bytes?: Uint8Array;
}

interface PendingJob {
  resolve: (result: { sizes: number[]; buffers: ArrayBuffer[] }) => void;
  reject: (error: Error) => void;
  onFrame?: () => void;
}

function defaultPoolSize(): number {
  const cores = typeof navigator !== "undefined" ? navigator.hardwareConcurrency || 4 : 4;
  return Math.max(1, Math.min(4, cores - 1));
}

export class EncoderPool {
  private readonly workers: Worker[] = [];
  /** Total pixels each worker is holding, used to balance assignment. */
  private readonly load: number[] = [];
  private readonly owner = new Map<number, number>();
  private readonly pending = new Map<number, PendingJob>();
  private nextJobId = 1;
  private terminated = false;

  constructor(size = defaultPoolSize()) {
    for (let i = 0; i < size; i++) {
      const worker = new Worker(new URL("./encoder.worker.ts", import.meta.url), { type: "module" });
      worker.onmessage = (event: MessageEvent<WorkerResponse>) => this.handleMessage(event.data);
      worker.onerror = (event) => {
        this.failAll(new Error(event.message || "The sticker encoder crashed."));
      };
      worker.onmessageerror = () => this.failAll(new Error("The sticker encoder crashed."));
      this.workers.push(worker);
      this.load.push(0);
    }
  }

  get isUsable(): boolean {
    return !this.terminated;
  }

  /** Hand a frame's pixels to a worker. The buffer is transferred, not copied. */
  store(frameId: number, rgba: Uint8ClampedArray<ArrayBuffer>, width: number, height: number): void {
    let target = 0;
    for (let i = 1; i < this.load.length; i++) {
      if (this.load[i] < this.load[target]) target = i;
    }
    this.load[target] += width * height;
    this.owner.set(frameId, target);
    this.send(target, { type: "store", frameId, width, height, data: rgba.buffer }, [rgba.buffer]);
  }

  /** Encode the given frames. `onFrame` fires once per finished frame. */
  async encode(
    frameIds: number[],
    settings: EncodeSettings,
    returnBytes: boolean,
    onFrame?: () => void,
  ): Promise<Map<number, EncodedFrame>> {
    if (this.terminated) throw new Error("The sticker encoder is not running.");

    const groups = new Map<number, number[]>();
    for (const frameId of frameIds) {
      const workerIndex = this.owner.get(frameId);
      if (workerIndex === undefined) throw new Error(`Frame ${frameId} was never stored`);
      const group = groups.get(workerIndex);
      if (group) group.push(frameId);
      else groups.set(workerIndex, [frameId]);
    }

    const results = new Map<number, EncodedFrame>();
    await Promise.all(
      [...groups].map(async ([workerIndex, ids]) => {
        const jobId = this.nextJobId++;
        const { sizes, buffers } = await new Promise<{ sizes: number[]; buffers: ArrayBuffer[] }>(
          (resolve, reject) => {
            this.pending.set(jobId, { resolve, reject, onFrame });
            this.send(workerIndex, { type: "encode", jobId, frameIds: ids, settings, returnBytes });
          },
        );
        ids.forEach((frameId, index) => {
          results.set(frameId, {
            size: sizes[index],
            bytes: returnBytes ? new Uint8Array(buffers[index]) : undefined,
          });
        });
      }),
    );
    return results;
  }

  /** Forget all stored frames, keeping the workers warm for the next conversion. */
  clear(): void {
    if (this.terminated) return;
    this.owner.clear();
    this.load.fill(0);
    this.workers.forEach((_, index) => this.send(index, { type: "clear" }));
  }

  terminate(): void {
    this.failAll(new Error("Conversion cancelled."));
  }

  private send(workerIndex: number, message: WorkerRequest, transfer: Transferable[] = []): void {
    this.workers[workerIndex].postMessage(message, transfer);
  }

  private handleMessage(message: WorkerResponse): void {
    const job = this.pending.get(message.jobId);
    if (!job) return;
    if (message.type === "progress") {
      job.onFrame?.();
      return;
    }
    this.pending.delete(message.jobId);
    if (message.type === "done") job.resolve({ sizes: message.sizes, buffers: message.buffers });
    else job.reject(new Error(message.message));
  }

  private failAll(error: Error): void {
    if (this.terminated) return;
    this.terminated = true;
    for (const worker of this.workers) worker.terminate();
    for (const job of this.pending.values()) job.reject(error);
    this.pending.clear();
    this.owner.clear();
  }
}

let shared: EncoderPool | null = null;

/** The page-wide encoder pool, created on first use and replaced if it died. */
export function getEncoderPool(): EncoderPool {
  if (!shared || !shared.isUsable) shared = new EncoderPool();
  return shared;
}

/** Stop all encoding immediately (used when the user cancels). */
export function killEncoderPool(): void {
  shared?.terminate();
  shared = null;
}
