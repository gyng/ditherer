import type {
  WorkerChainEntry,
  WorkerFilterRequest,
  workerRPC,
} from "@gyng/ditherer-filters/client";
type Samples = {
  pixels: number[];
  images: number[];
  use?: boolean;
  recovery?: "waiting" | "retry" | "blocked";
  slow?: number;
  baseline?: number;
  settings?: string;
  pending?: { settings: string; frames: number };
};
const samplesPerPath = 6;
const median = (times: number[]) => times.slice(1).sort((a, b) => a - b)[2];

// Time the complete round trip, from taking the snapshot to drawing the
// result. Alternate regular frames rather than rendering any frame twice.
export class VideoTransfers {
  private readonly samples = new Map<string, Samples>();

  reset() {
    this.samples.clear();
  }

  key(width: number, height: number, chain: WorkerChainEntry[], linearize: boolean) {
    if (
      width * height < 262144 ||
      width * height > 8388608 ||
      chain.some((e) => e.area || (e.resolution ?? 1) !== 1)
    )
      return "";
    const key = JSON.stringify([
      width,
      height,
      linearize,
      ...chain.map((e) => [e.filterName, e.previewSize, !!e.mix, !!e.branch]),
    ]);
    const entry = this.samples.get(key);
    if (entry) {
      // Returning to a warm worker setting need not interrupt eligibility.
      // Keep sampling animated controls together until they settle.
      let settings: string;
      try {
        settings = JSON.stringify(chain.map((e) => [e.options, e.mix, e.branch]));
      } catch {
        return key;
      }
      if (settings.length > 65536) return key;
      entry.settings ??= settings;
      if (entry.settings === settings) delete entry.pending;
      else if (entry.pending?.settings !== settings) entry.pending = { settings, frames: 1 };
      else if (++entry.pending.frames >= samplesPerPath) this.samples.delete(key);
    }
    return key;
  }

  next(key: string) {
    const entry = this.samples.get(key);
    if (entry?.recovery) return entry.recovery === "retry";
    return entry?.use ?? (!!entry && entry.pixels.length > entry.images.length);
  }

  record(key: string, tried: boolean, eligible: boolean, received: boolean, elapsed: number) {
    let entry = this.samples.get(key);
    if (!eligible) {
      if (entry && tried) {
        // A slider edit may have invalidated the worker's calibration.
        // Allow one retry. A route that only works for pixels must not
        // try a failing bitmap on every other video frame.
        entry.recovery = entry.recovery ? "blocked" : "waiting";
      } else if (entry) {
        // A byte frame also lost eligibility. The worker is recalibrating,
        // so neither transfer can use the old round-trip baseline.
        this.samples.delete(key);
      }
      return;
    }
    if (!entry) {
      if (this.samples.size >= 32) this.samples.delete(this.samples.keys().next().value!);
      entry = { pixels: [], images: [] };
      this.samples.set(key, entry);
    }
    if (entry.recovery) {
      if (!tried) {
        // This reply confirms eligibility for the pending image. It
        // isn't another pixel timing sample for the same pair.
        if (entry.recovery === "waiting") entry.recovery = "retry";
        return;
      }
      delete entry.recovery;
    }
    if (tried && !received) entry.use = false;
    if (entry.use === true && received && entry.baseline !== undefined) {
      // Transfer timing includes capture and presentation, which the worker
      // cannot see. Compare fresh frames if the previous win stops holding.
      const adjustment = elapsed > 1.05 * entry.baseline + 0.1 ? 1 : -1;
      entry.slow = Math.max(0, (entry.slow ?? 0) + adjustment);
      if (entry.slow >= 5) this.samples.delete(key);
    }
    if (entry.use !== undefined) return;
    const times = received ? entry.images : entry.pixels;
    if (times.length < samplesPerPath) times.push(elapsed);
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
    if (entry.images.length >= samplesPerPath && entry.pixels.length >= samplesPerPath) {
      entry.baseline = median(entry.pixels);
      entry.use = median(entry.images) < 0.95 * entry.baseline;
    }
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
