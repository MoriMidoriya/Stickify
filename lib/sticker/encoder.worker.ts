/// <reference lib="webworker" />

/**
 * WebP still-image encoder worker.
 *
 * Holds the raw RGBA rectangles of one conversion in memory and encodes them
 * with libwebp (WASM) on request. Keeping the pixels here means the quality
 * search can re-encode at different settings without re-sending megabytes of
 * pixel data from the page each time.
 */

import encode from "@jsquash/webp/encode";
import type { EncodeSettings, WorkerRequest, WorkerResponse } from "./encoderProtocol";
import { soften } from "./soften";

declare const self: DedicatedWorkerGlobalScope;

interface StoredFrame {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

const frames = new Map<number, StoredFrame>();

function toLibwebpOptions(settings: EncodeSettings) {
  if (settings.lossless) {
    return {
      lossless: 1,
      // In lossless mode "quality" is compression effort, not fidelity.
      quality: settings.quality,
      method: settings.method,
      near_lossless: settings.nearLossless ?? 100,
      exact: 0,
    };
  }
  return {
    lossless: 0,
    quality: settings.quality,
    method: settings.method,
    // Keep transparency edges crisp; the alpha plane is cheap.
    alpha_quality: 100,
    exact: 0,
  };
}

function post(message: WorkerResponse, transfer: Transferable[] = []): void {
  self.postMessage(message, transfer);
}

async function runJob(request: Extract<WorkerRequest, { type: "encode" }>): Promise<void> {
  const options = toLibwebpOptions(request.settings);
  const sizes: number[] = [];
  const buffers: ArrayBuffer[] = [];

  for (const frameId of request.frameIds) {
    const frame = frames.get(frameId);
    if (!frame) throw new Error(`Frame ${frameId} was never sent to the encoder`);

    const softness = request.settings.lossless ? 0 : (request.settings.softness ?? 0);
    const pixels =
      softness > 0 ? soften(frame.data, frame.width, frame.height, softness as 1 | 2) : frame.data;

    const encoded = await encode(
      { data: pixels, width: frame.width, height: frame.height } as ImageData,
      options,
    );
    sizes.push(encoded.byteLength);
    if (request.returnBytes) buffers.push(encoded);
    post({ type: "progress", jobId: request.jobId });
  }

  post({ type: "done", jobId: request.jobId, sizes, buffers }, buffers);
}

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const request = event.data;
  switch (request.type) {
    case "store":
      frames.set(request.frameId, {
        data: new Uint8ClampedArray(request.data),
        width: request.width,
        height: request.height,
      });
      break;
    case "clear":
      frames.clear();
      break;
    case "encode":
      runJob(request).catch((error: unknown) => {
        post({
          type: "error",
          jobId: request.jobId,
          message: error instanceof Error ? error.message : String(error),
        });
      });
      break;
  }
};
