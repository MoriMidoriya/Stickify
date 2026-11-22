/** Messages exchanged between the page and the encoder workers. */

export interface EncodeSettings {
  /** Lossless (VP8L) instead of lossy (VP8). */
  lossless: boolean;
  /** Lossy: fidelity 0-100. Lossless: compression effort 0-100. */
  quality: number;
  /** libwebp speed/size trade-off, 0 (fast) to 6 (small). */
  method: number;
  /** Lossless only: 100 = exact, lower values pre-smooth pixels to compress better. */
  nearLossless?: number;
  /**
   * Pre-blur applied before lossy encoding: 0 = none, 1 = light, 2 = medium.
   * At very small file budgets a slightly soft picture at a higher quality
   * setting looks much better than a sharp one full of block artefacts.
   */
  softness?: 0 | 1 | 2;
}

export type WorkerRequest =
  | { type: "store"; frameId: number; width: number; height: number; data: ArrayBuffer }
  | { type: "clear" }
  | {
      type: "encode";
      jobId: number;
      frameIds: number[];
      settings: EncodeSettings;
      /** False when only the encoded sizes are needed (quality search probes). */
      returnBytes: boolean;
    };

export type WorkerResponse =
  | { type: "progress"; jobId: number }
  | { type: "done"; jobId: number; sizes: number[]; buffers: ArrayBuffer[] }
  | { type: "error"; jobId: number; message: string };
