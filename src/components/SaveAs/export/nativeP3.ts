import type { FilterState } from "context/filterContextValue";
import { createFilterWorker, USE_WORKER } from "@gyng/ditherer-filters/client";
import { serializeOptions } from "utils/serializeOptions";

// Only re-render from the original when every operation can be replayed in
// Display P3. Otherwise the visible sRGB result remains authoritative.
export async function nativeP3(
  state: FilterState,
  width: number,
  height: number,
  signal?: AbortSignal,
) {
  const image = state.inputImage;
  if (
    !image ||
    state.video ||
    state.scale !== 1 ||
    state.layers.length ||
    image.width !== width ||
    image.height !== height
  )
    return null;
  const active = state.chain.filter((e) => e.enabled && e.filter.name !== "None");
  if (
    active.some(
      (e) =>
        e.area ||
        e.branch ||
        e.mix ||
        e.keys ||
        e.audioMod ||
        (e.resolution ?? 1) !== 1 ||
        !e.filter.colorOperation?.(e.filter.options ?? {}),
    )
  )
    return null;
  const chain = active.map((e) => ({
    id: e.id,
    filterName: e.filter.name,
    displayName: e.displayName,
    options: serializeOptions(e.filter.options),
  }));
  if (state.convertGrayscale)
    chain.unshift({ id: "pre", filterName: "Grayscale", displayName: "Grayscale", options: {} });
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { colorSpace: "display-p3" });
  if (ctx?.getContextAttributes?.().colorSpace !== "display-p3") return null;
  ctx.drawImage(image, 0, 0, width, height);
  if (!chain.length) return canvas;
  if (!USE_WORKER || chain.length > 16 || !state.webglAcceleration) return null;
  signal?.throwIfAborted();
  const pixels = ctx.getImageData(0, 0, width, height, { colorSpace: "display-p3" });
  if (pixels.colorSpace !== "display-p3") return null;
  const worker = createFilterWorker(20000);
  signal?.addEventListener("abort", worker.dispose, { once: true });
  try {
    const imageData = pixels.data.buffer as ArrayBuffer;
    const result = await worker.run(
      {
        imageData,
        width,
        height,
        chain,
        displayP3: true,
        stepOutputs: false,
        frameIndex: 0,
        isAnimating: false,
        linearize: state.linearize,
        webglAcceleration: true,
        wasmAcceleration: false,
        convertGrayscale: false,
        prevInputs: {},
        prevOutputs: {},
        emaMaps: {},
        degaussFrame: -2147483648,
      },
      [imageData],
    );
    signal?.throwIfAborted();
    if (result.stepTimes.length !== chain.length) return null;

    ctx.putImageData(
      new ImageData(new Uint8ClampedArray(result.imageData), width, height, {
        colorSpace: "display-p3",
      }),
      0,
      0,
    );
    return canvas;
  } finally {
    signal?.removeEventListener("abort", worker.dispose);
    worker.dispose();
  }
}
