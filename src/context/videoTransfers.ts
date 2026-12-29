import type {
  WorkerChainEntry,
  WorkerFilterRequest,
  workerRPC,
} from "@gyng/ditherer-filters/client";
type Samples = { pixels: number[]; images: number[]; use?: boolean; waiting?: boolean };
const median = (times: number[]) => times.slice(1).sort((a, b) => a - b)[2];

// Time the complete round trip, from taking the snapshot to drawing the
// result. Alternate regular frames rather than rendering any frame twice.
export class VideoTransfers {
  private readonly samples = new Map<string, Samples>();

  key(width: number, height: number, chain: WorkerChainEntry[], linearize: boolean) {
    if (
      width * height < 262144 ||
      width * height > 8388608 ||
      chain.some((e) => e.area || (e.resolution ?? 1) !== 1)
    )
      return "";
    return JSON.stringify([
      width,
      height,
      linearize,
      ...chain.map((e) => [e.filterName, e.previewSize, !!e.mix, !!e.branch]),
    ]);
  }

  next(key: string) {
    const entry = this.samples.get(key);
    if (entry?.waiting) return false;
    return entry?.use ?? (!!entry && entry.pixels.length > entry.images.length);
  }

  record(key: string, tried: boolean, eligible: boolean, received: boolean, elapsed: number) {
    if (!eligible && !tried) return;
    let entry = this.samples.get(key);
    if (!entry) {
      if (this.samples.size >= 32) this.samples.delete(this.samples.keys().next().value!);
      entry = { pixels: [], images: [] };
      this.samples.set(key, entry);
    }
    // Slider changes can trigger a new worker calibration on the same
    // transfer route. Resume trials after the first compatible GPU frame.
    entry.waiting = !eligible;
    if (entry.waiting) return;
    if (tried && !received) entry.use = false;
    if (entry.use !== undefined) return;
    (received ? entry.images : entry.pixels).push(elapsed);
    // Discard the first frame on each path, including shader compilation.
    // Two consecutive warm images costing at least half a 60 Hz frame
    // more than pixels are enough to stop probing a slow transfer.
    if (received && entry.images.length >= 3) {
      const slowestPixels = Math.max(...entry.pixels.slice(-2));
      const fastestImage = Math.min(...entry.images.slice(-2));
      if (fastestImage > slowestPixels + Math.max(1000 / 120, 0.5 * slowestPixels)) {
        entry.use = false;
        return;
      }
    }
    if (entry.images.length >= 6 && entry.pixels.length >= 6)
      entry.use = median(entry.images) < 0.95 * median(entry.pixels);
  }
}

// Only use the asynchronous path for images the worker can consume. Keep
// the regular pixel read synchronous with the frame's source and timestamp.
export async function sendWorkerFrame(
  context: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  request: Omit<WorkerFilterRequest, "imageData" | "inputBitmap">,
  transfers: ArrayBuffer[],
  send: typeof workerRPC,
  snapshotIsCurrent?: () => boolean,
) {
  if (snapshotIsCurrent && !transfers.length) {
    let image: ImageBitmap | undefined;
    try {
      image = await createImageBitmap(context.canvas);
    } catch {
      // Some canvas formats are readable but cannot become a bitmap.
    }
    try {
      if (!snapshotIsCurrent()) throw new Error("Frame superseded");
      if (image)
        return await send({ ...request, inputBitmap: image, imageData: new ArrayBuffer(0) }, [
          image,
        ]);
    } finally {
      image?.close();
    }
  }
  const imageData = context.getImageData(0, 0, request.width, request.height).data
    .buffer as ArrayBuffer;
  return send({ ...request, imageData }, [imageData, ...transfers]);
}
