import type { FrameTiming } from "../filters/types";
import type { FilterArea } from "../utils/area";
import type { FilterBranch } from "../utils/branch";
import type { FilterMix } from "../utils/mix";

export type SerializedOptionMap = Record<string, unknown>;

export interface WorkerChainEntry {
  /** Its place among the entries that are on, as earlier ones may not be sent again. */
  place?: number;
  id: string;
  filterName: string;
  displayName: string;
  options: SerializedOptionMap | undefined;
  /** The share of the full size to work at, 1 if left out. */
  resolution?: number;
  /** With stepOutputs off, request a display-only preview up to this long edge (max 1024). */
  previewSize?: number;
  mix?: FilterMix;
  area?: FilterArea;
  branch?: FilterBranch;
}

export interface WorkerFilterRequest extends FrameTiming {
  /** Report step boundaries and wait for graphics recovery on this frame. */
  progress?: boolean;
  /** One more attempt with the longer startup allowance per step. */
  retry?: boolean;
  /** Live also needs resource counts and handles graphics loss on its own clock. */
  monitor?: boolean;
  /** A new scene can have the same filter names but different shader variants. */
  firstFrame?: boolean;
  /** A transferable input for WebGPU video playback. Pass an empty imageData
   * when set. The worker consumes the bitmap and may return bytes on fallback. */
  inputBitmap?: ImageBitmap;
  imageData: ArrayBuffer;
  /** The original picture for areas, where `imageData` is what earlier filters made of it. */
  sourceData?: ArrayBuffer;
  /** Of the original, as filters before may have changed the size. */
  sourceWidth?: number;
  sourceHeight?: number;
  width: number;
  height: number;
  chain: WorkerChainEntry[];
  frameIndex: number;
  isAnimating: boolean;
  /** False leaves out the picture after each step, except where a filter needs it next time. */
  stepOutputs?: boolean;
  /** Opt in to sharing the final step's pixels with result.imageData.
   * Treat both as read-only and transfer a shared buffer only once. */
  shareFinalOutput?: boolean;
  /** Set false to compare separate WebGL draws. To disable WebGPU as well, set webgpu to false. */
  autoFuse?: boolean;
  /** Allow WebGPU for compatible opaque operations. Falls back to the normal worker. */
  webgpu?: boolean;
  displayP3?: boolean;
  hasVideoInput?: boolean;
  linearize: boolean;
  wasmAcceleration: boolean;
  webglAcceleration: boolean;
  convertGrayscale: boolean;
  prevOutputs: Record<string, ArrayBuffer>;
  // Previous-frame *input* (pre-filter) bytes, keyed by chain-entry id.
  // Used by filters that compare the current frame to its predecessor
  // (motion vectors, error-diffusion temporal bleed, temporal-edge).
  prevInputs: Record<string, ArrayBuffer>;
  // Per-entry EMA (exponential moving average of input across frames),
  // stored as the underlying Float32 ArrayBuffer so structured-clone can
  // pass it across the worker boundary without copying into JSON.
  emaMaps: Record<string, ArrayBuffer>;
  // Frame index of the most recent degauss trigger, propagated to
  // filters that consume it (rgbStripe). -Infinity is the "never
  // triggered" sentinel; wire format uses a finite small number so it
  // survives JSON/structured-clone.
  degaussFrame: number;
}

export interface WorkerPrevOutputFrame {
  imageData: ArrayBuffer;
  /** What the filter itself drew, where that is not what the next one gets. */
  worked?: ArrayBuffer;
  width: number;
  height: number;
}

/** The WebGPU decision for a step or group, independent of the actual backend label. */
export type WebGPUReason =
  | "disabled"
  | "unavailable"
  | "adapter"
  | "software"
  | "device"
  | "timeout"
  | "loading"
  | "playback"
  | "settings"
  | "webgl-off"
  | "small"
  | "transparent"
  | "detail"
  | "sampling"
  | "checking"
  | "quality"
  | "drift"
  | "speed"
  | "failed"
  | "faster";

export interface WorkerStepTime {
  id?: string;
  // User-visible label for the chain entry (may differ from the canonical
  // filter name when a chain entry has been renamed).
  name: string;
  // Canonical filter name from the FilterDefinition — used by the slow-
  // filter registry so runtime throttling is consistent regardless of
  // the user's display-label choices.
  filterName?: string;
  /** Includes output readback for a single step. Multiple WebGL submissions
   * can share a final wait which cannot be attributed to just one step. */
  ms: number;
  backend?: string;
  /** Reason for selecting or declining WebGPU for this render. */
  webgpuReason?: WebGPUReason;
  /** The measured duration covers this many consecutive steps, including this one. */
  groupSize?: number;
  /** Included in ms. Time spent resizing and copying the picture around a reduced draw. */
  resizeMs?: number;
  /** Active renderer comparison. A quality controller may wait briefly for its result. */
  calibrating?: boolean;
  /** For budgeting only. A fused draw's whole cost may be charged to its
   * slowest warm reference step. The measured times above are unchanged. */
  budgetMs?: number;
}

export interface WorkerFilterResult {
  /** An opaque video frame on a settled GPU route that can try bitmap transfers. */
  bitmapEligible?: true;
  /** Only for a bitmap request. When present imageData is empty. Close after drawing. */
  bitmap?: ImageBitmap;
  textures?: number;
  imageData: ArrayBuffer;
  width: number;
  height: number;
  stepTimes: WorkerStepTime[];
  prevOutputs: Record<string, WorkerPrevOutputFrame>;
  /** Reduced step images. Never use these as filter inputs or temporal history. */
  previews?: Record<string, WorkerPrevOutputFrame>;
  // Snapshot of per-entry previous-input buffers after the chain ran,
  // for the main thread to forward into the next frame's request.
  prevInputs: Record<string, ArrayBuffer>;
  // Updated EMA buffers keyed by entry id.
  emaMaps: Record<string, ArrayBuffer>;
}

export interface WorkerRequestMessage extends WorkerFilterRequest {
  id: number;
}

export interface WorkerSuccessMessage {
  id: number;
  result: WorkerFilterResult;
}

export interface WorkerErrorMessage {
  id: number;
  error: string;
}

export type WorkerResponseMessage =
  | WorkerSuccessMessage
  | WorkerErrorMessage
  | { id: number; step: number }
  | { id: number; waiting: true };
