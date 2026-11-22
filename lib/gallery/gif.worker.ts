/// <reference lib="webworker" />

/**
 * GIF encoder worker. Receives finished RGBA frames one at a time and writes
 * them into a GIF, so the page never holds more than a few frames in memory.
 */

import { GIFEncoder, applyPalette, quantize, type GifStream } from "gifenc";

declare const self: DedicatedWorkerGlobalScope;

export type GifWorkerRequest =
  | { type: "start"; width: number; height: number }
  | { type: "frame"; data: ArrayBuffer; delay: number }
  | { type: "finish" };

export type GifWorkerResponse =
  | { type: "frame" }
  | { type: "done"; data: ArrayBuffer }
  | { type: "error"; message: string };

let gif: GifStream | null = null;
let width = 0;
let height = 0;

function post(message: GifWorkerResponse, transfer: Transferable[] = []): void {
  self.postMessage(message, transfer);
}

function writeFrame(data: ArrayBuffer, delay: number): void {
  if (!gif) throw new Error("GIF encoder was not started");
  const rgba = new Uint8Array(data);
  const pixels = width * height;

  let hasTransparency = false;
  for (let i = 3; i < rgba.length; i += 4) {
    if (rgba[i] < 128) {
      hasTransparency = true;
      break;
    }
  }

  // Quantise colour at full 5-6-5 precision. Transparency is added afterwards
  // as one reserved palette slot, which looks far better than quantising
  // alpha together with colour at 4 bits per channel.
  const palette = quantize(rgba, hasTransparency ? 255 : 256, { format: "rgb565" });
  const index = applyPalette(rgba, palette, "rgb565");

  let transparentIndex = -1;
  if (hasTransparency) {
    transparentIndex = palette.length;
    palette.push([0, 0, 0]);
    for (let i = 0; i < pixels; i++) {
      if (rgba[i * 4 + 3] < 128) index[i] = transparentIndex;
    }
  }

  gif.writeFrame(index, width, height, {
    palette,
    delay,
    transparent: hasTransparency,
    transparentIndex: Math.max(0, transparentIndex),
    // Clear each frame before the next so see-through areas never show old pixels.
    dispose: hasTransparency ? 2 : -1,
  });
}

self.onmessage = (event: MessageEvent<GifWorkerRequest>) => {
  const request = event.data;
  try {
    if (request.type === "start") {
      gif = GIFEncoder();
      width = request.width;
      height = request.height;
    } else if (request.type === "frame") {
      writeFrame(request.data, request.delay);
      post({ type: "frame" });
    } else {
      if (!gif) throw new Error("GIF encoder was not started");
      gif.finish();
      const bytes = gif.bytes();
      gif = null;
      post({ type: "done", data: bytes.buffer as ArrayBuffer }, [bytes.buffer as ArrayBuffer]);
    }
  } catch (error) {
    post({ type: "error", message: error instanceof Error ? error.message : String(error) });
  }
};
