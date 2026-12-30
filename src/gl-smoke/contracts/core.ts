import {
  filterIndex,
  getFilterHistory,
  mixWithInput,
  nearest,
  runFilterChain,
  serializePalette,
  THEMES,
  colorDistance,
  user,
  type FilterArea,
  type FilterBranch,
  type FilterMask,
} from "@gyng/ditherer-filters";
import { workerRPC } from "@gyng/ditherer-filters/client";
import { applyPaletteToBuffer } from "../../../packages/ditherer-filters/src/palettes/backend";
import { renderColorsGL } from "../../../packages/ditherer-filters/src/palettes/paletteGL";
import { makeGradientCanvas, makeSmoothRamp } from "../fixtures";
import { glCalls } from "../instrumentation";
import { shaderValidationOverrides } from "../profiles";
import { halftoneSamples } from "./halftone";

// Browser Canvas readback is needed to test both the GLSL and CPU paths.
export const runColorFusion = async (): Promise<{ ok: true } | { ok: false; reason: string }> => {
  const source = document.createElement("canvas");
  source.width = source.height = 1;
  const ctx = source.getContext("2d")!;
  ctx.fillStyle = "rgb(100,100,100)";
  ctx.fillRect(0, 0, 1, 1);
  for (const fuse of [false, true]) {
    const chain = [0, 1].map((i) => ({
      id: String(i),
      filter: "Brightness/Contrast",
      options: {
        ...filterIndex["Brightness/Contrast"].defaults,
        exposure: 1.004,
        highPrecision: fuse,
      },
    }));
    const before = glCalls.drawCalls;
    const result = await runFilterChain(
      source,
      chain,
      { linearize: false },
      { retainStepCanvases: false },
    );
    if (glCalls.drawCalls - before !== (fuse ? 1 : 2))
      return {
        ok: false,
        reason: "Expected one draw for fused adjustments and two for separate steps",
      };
    if (fuse) {
      const retained = await runFilterChain(source, chain, { linearize: false });
      if (pixelsOf(retained.steps[0].canvas)[0] !== 100 || pixelsOf(retained.canvas)[0] !== 101)
        return { ok: false, reason: "Retained prefix corrupted group precision" };
      for (const boundary of [
        { resolution: 0.5 },
        { mix: { strength: 0.5 } },
        { options: { ...chain[1].options, palette: { name: "nearest", options: { levels: 2 } } } },
      ]) {
        const stopped = await runFilterChain(source, [chain[0], { ...chain[1], ...boundary }], {
          linearize: false,
        });
        if (stopped.steps[0].backend === "Fused")
          return { ok: false, reason: "Fused across a resolution, mix or palette boundary" };
      }
    }
    const expected = fuse ? 101 : 100;
    if (pixelsOf(result.canvas)[0] !== expected || (fuse && result.steps[0].backend !== "Fused"))
      return { ok: false, reason: "Precision chain rounded early or failed to fuse" };
    const worker = await workerRPC({
      imageData: ctx.getImageData(0, 0, 1, 1).data.buffer,
      width: 1,
      height: 1,
      stepOutputs: false,
      chain: chain.map(({ id, filter, options }) => ({
        id,
        displayName: filter,
        filterName: filter,
        options: {
          brightness: 0,
          contrast: 0,
          gamma: 1,
          exposure: options.exposure,
          highPrecision: fuse,
        },
      })),
      frameIndex: 0,
      isAnimating: false,
      linearize: false,
      wasmAcceleration: false,
      webglAcceleration: true,
      convertGrayscale: false,
      prevOutputs: {},
      prevInputs: {},
      emaMaps: {},
      degaussFrame: -2147483648,
    });
    if (
      worker.stepTimes[0].backend !== "Fused" ||
      new Uint8ClampedArray(worker.imageData)[0] !== expected
    )
      return { ok: false, reason: "Worker precision chain mismatch" };
  }
  for (const linearize of [true, false]) {
    const chain = [
      {
        id: "0",
        displayName: "Brightness/Contrast",
        filterName: "Brightness/Contrast",
        options: { exposure: 1.2, gamma: 1.3, brightness: 8, contrast: 0.1 },
      },
      {
        id: "1",
        displayName: "Invert",
        filterName: "Invert",
        options: { invertR: true, invertG: false, invertB: true, invertA: false },
      },
      { id: "2", displayName: "Grayscale", filterName: "Grayscale", options: {} },
      {
        id: "3",
        displayName: "Brightness/Contrast",
        filterName: "Brightness/Contrast",
        options: { exposure: 0.9, gamma: 1.1, brightness: -2, contrast: 0.3 },
      },
      ...[
        [
          "Levels",
          { blackPoint: 9, whitePoint: 247, gamma: 1.1, outputBlack: 8, outputWhite: 240 },
        ],
        ["Sepia", { intensity: 0.6 }],
        ["Curves", { channel: "RGB", points: "[[0,0],[120,90],[255,255]]" }],
        ["Posterize", { levels: 7 }],
        ["Curves", { channel: "LUMA", points: "[[0,1],[1,0]]" }],
      ].map(([name, opts], i) => ({
        id: String(4 + i),
        displayName: String(name),
        filterName: String(name),
        options: {
          ...(opts as Record<string, unknown>),
          palette: { name: "nearest", options: { levels: 256 } },
        },
      })),
    ];
    const render = async (stepOutputs: boolean, alpha = 255, spatial = false) =>
      workerRPC({
        imageData: Uint8ClampedArray.from({ length: 4096 }, (_, i) =>
          i % 4 === 3 ? alpha : (Math.imul(i + 1, 2654435761) >>> 11) & 255,
        ).buffer,
        width: 32,
        height: 32,
        chain: spatial
          ? ["Woven Cloth", "Knitted", "Frost"].map((name, i) => ({
              displayName: name,
              filterName: name,
              id: String(i),
              options: {},
            }))
          : chain,
        stepOutputs,
        frameIndex: 0,
        isAnimating: false,
        linearize,
        wasmAcceleration: false,
        webglAcceleration: true,
        convertGrayscale: false,
        prevOutputs: {},
        prevInputs: {},
        emaMaps: {},
        degaussFrame: -2147483648,
      });
    const spatial = await render(false, 255, true);
    const reference = new Uint8Array((await render(true, 255, true)).imageData);
    if (
      spatial.stepTimes.filter((t) => t.backend === "Resident").length !== 2 ||
      new Uint8Array(spatial.imageData).some((v, i) => v !== reference[i])
    )
      return { ok: false, reason: "Spatial GPU chain differs from individual draws" };
    if ((await render(false, 128, true)).stepTimes.some((t) => t.backend === "Resident"))
      return { ok: false, reason: "Spatial passes crossed partial coverage" };
    const automatic = await render(false),
      separate = await render(true);
    const a = new Uint8ClampedArray(automatic.imageData),
      b = new Uint8ClampedArray(separate.imageData);
    const mismatch = a.findIndex((v, i) => v !== b[i]);
    if (
      mismatch !== -1 ||
      automatic.stepTimes.filter((step) => step.backend === "Fused").length !== chain.length - 1
    )
      return {
        ok: false,
        reason:
          "Automatic color fusion mismatch " +
          linearize +
          " at " +
          mismatch +
          " " +
          a[mismatch] +
          " vs " +
          b[mismatch],
      };
    if ((await render(false, 123)).stepTimes.some((step) => step.backend === "Fused"))
      return { ok: false, reason: "Automatic fusion crossed partial alpha" };
  }
  return { ok: true };
};
export const runGrayAgreement = async (): Promise<{ ok: true } | { ok: false; reason: string }> => {
  for (const linearize of [false, true])
    for (const webglAcceleration of [false, true]) {
      const data = Uint8ClampedArray.of(
        255,
        0,
        0,
        255,
        0,
        255,
        0,
        255,
        0,
        0,
        255,
        255,
        255,
        255,
        255,
        128,
        0,
        0,
        0,
        0,
      );
      const result = await workerRPC({
        imageData: data.buffer,
        width: 5,
        height: 1,
        chain: [],
        frameIndex: 0,
        isAnimating: false,
        linearize,
        wasmAcceleration: false,
        webglAcceleration,
        convertGrayscale: true,
        prevOutputs: {},
        prevInputs: {},
        emaMaps: {},
        degaussFrame: -2147483648,
      });
      const out = new Uint8ClampedArray(result.imageData);
      const gray = linearize ? [127, 220, 76, 255, 0] : [85, 85, 85, 255, 0];
      for (let i = 0; i < out.length; i++) {
        const expected = i % 4 === 3 ? data[i] : gray[i >> 2];
        if (Math.abs(out[i] - expected) > (i % 4 === 3 ? 0 : 1))
          return {
            ok: false,
            reason: `Grayscale gamma=${linearize} GL=${webglAcceleration} byte ${i} was ${out[i]}, expected ${expected}`,
          };
      }
    }
  return { ok: true };
};
export const runWorkerCrt = async (): Promise<{ ok: true } | { ok: false; reason: string }> => {
  const width = 16;
  const height = 16;
  const inputCanvas = makeGradientCanvas(width, height);
  const inputContext = inputCanvas.getContext("2d", { willReadFrequently: true });
  if (!inputContext) return { ok: false, reason: "worker CRT input has no 2d context" };
  const input = inputContext.getImageData(0, 0, width, height).data;
  const workerDefaults = { ...(filterIndex.rgbStripe.defaults ?? {}) };
  delete workerDefaults.palette;

  try {
    const result = await workerRPC({
      imageData: input.slice().buffer,
      width,
      height,
      chain: [
        {
          id: "crt-worker-smoke",
          filterName: "rgbStripe",
          displayName: "CRT emulation",
          options: workerDefaults,
        },
      ],
      frameIndex: 0,
      isAnimating: false,
      linearize: false,
      wasmAcceleration: false,
      webglAcceleration: true,
      convertGrayscale: false,
      prevOutputs: {},
      prevInputs: {},
      emaMaps: {},
      degaussFrame: -2147483648,
    });
    const output = new Uint8ClampedArray(result.imageData);
    let changedChannels = 0;
    for (let i = 0; i < output.length; i += 4) {
      if (output[i] !== input[i]) changedChannels += 1;
      if (output[i + 1] !== input[i + 1]) changedChannels += 1;
      if (output[i + 2] !== input[i + 2]) changedChannels += 1;
    }
    return changedChannels > width * height
      ? { ok: true }
      : { ok: false, reason: `worker CRT changed only ${changedChannels} color channels` };
  } catch (error) {
    return {
      ok: false,
      reason: `worker CRT threw: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
};

export const runWorkerSpecFilters = async (): Promise<
  { ok: true } | { ok: false; reason: string }
> => {
  const width = 48;
  const height = 32;
  const inputCanvas = makeGradientCanvas(width, height);
  const inputContext = inputCanvas.getContext("2d", { willReadFrequently: true });
  if (!inputContext) return { ok: false, reason: "spec-filter worker input has no 2d context" };
  const input = inputContext.getImageData(0, 0, width, height).data;
  const names = [
    "Apollo Slow-Scan TV",
    "PAL / SECAM",
    "Fax Machine",
    "Gameboy Camera",
    "Teletext",
    "Wavelet Codec",
  ];
  const temporalNames = new Set([
    "Apollo Slow-Scan TV",
    "PAL / SECAM",
    "Fax Machine",
    "Gameboy Camera",
  ]);

  try {
    for (const name of names) {
      const filter = filterIndex[name];
      if (!filter) return { ok: false, reason: `${name} is missing from the worker registry` };
      const options: Record<string, unknown> = { ...(filter.defaults ?? {}) };
      const palette = options.palette as Parameters<typeof serializePalette>[0] | undefined;
      // Exercise the same executable-palette -> structured-clone-safe payload
      // conversion used by FilterContext before worker dispatch.
      if (palette) options.palette = serializePalette(palette);
      const id = `spec-worker-${name}`;
      const first = await workerRPC({
        imageData: input.slice().buffer,
        width,
        height,
        chain: [{ id, filterName: name, displayName: name, options }],
        frameIndex: 0,
        isAnimating: true,
        linearize: false,
        wasmAcceleration: false,
        webglAcceleration: true,
        convertGrayscale: false,
        prevOutputs: {},
        prevInputs: {},
        emaMaps: {},
        degaussFrame: -2147483648,
      });
      if (first.width !== width || first.height !== height) {
        return {
          ok: false,
          reason: `${name} worker size drifted to ${first.width}x${first.height}`,
        };
      }
      const history = getFilterHistory(filter);
      const pixelBytes = width * height * 4;
      // Output snapshots also carry step previews. Input/EMA snapshots exist
      // only for filters that consume them; requiring all three wastes memory.
      if (
        first.stepTimes.length !== 1 ||
        first.prevOutputs[id]?.imageData.byteLength !== pixelBytes ||
        Boolean(first.prevInputs[id]) !== Boolean(history.prevInput) ||
        (history.prevInput && first.prevInputs[id]?.byteLength !== pixelBytes) ||
        Boolean(first.emaMaps[id]) !== Boolean(history.ema) ||
        (history.ema &&
          first.emaMaps[id]?.byteLength !== pixelBytes * Float32Array.BYTES_PER_ELEMENT)
      ) {
        return {
          ok: false,
          reason: `${name} did not complete a worker step with its declared temporal snapshots`,
        };
      }
      const output = new Uint8ClampedArray(first.imageData);
      let changed = 0;
      let low = 255;
      let high = 0;
      for (let i = 0; i < output.length; i += 4) {
        if (
          output[i] !== input[i] ||
          output[i + 1] !== input[i + 1] ||
          output[i + 2] !== input[i + 2]
        )
          changed += 1;
        if (output[i + 3] < 200)
          return { ok: false, reason: `${name} worker emitted transparent pixels` };
        const luma = output[i] * 0.299 + output[i + 1] * 0.587 + output[i + 2] * 0.114;
        low = Math.min(low, luma);
        high = Math.max(high, luma);
      }
      if (changed < width || high - low < 8) {
        return {
          ok: false,
          reason: `${name} worker output was inert (changed=${changed}, range=${(high - low).toFixed(2)})`,
        };
      }

      if (temporalNames.has(name)) {
        const second = await workerRPC({
          imageData: input.slice().buffer,
          width,
          height,
          chain: [{ id, filterName: name, displayName: name, options }],
          frameIndex: 1,
          isAnimating: true,
          linearize: false,
          wasmAcceleration: false,
          webglAcceleration: true,
          convertGrayscale: false,
          prevOutputs: { [id]: first.prevOutputs[id].imageData },
          prevInputs: first.prevInputs,
          emaMaps: first.emaMaps,
          degaussFrame: -2147483648,
        });
        if (second.stepTimes.length !== 1 || !second.prevOutputs[id]) {
          return { ok: false, reason: `${name} failed its second worker/temporal frame` };
        }
      }
    }
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      reason: `spec-filter worker threw: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
};

// Quantize's whole job is "emit only palette colours". shaderValidationOverrides
// already injects a 3-colour palette to wake the shader up (its default palette
// is identity, which returns the input untouched) — but the sweep then only
// checks alpha and peak luma, so an inverted u_algo or a broken nearest-match
// would sail through. Assert the output is actually a subset of that palette.
export const runQuantizePaletteSubset = (): { ok: true } | { ok: false; reason: string } => {
  const filter = filterIndex.Quantize;
  const colors = [
    [0, 0, 0],
    [255, 255, 255],
    [255, 64, 32],
  ];
  const source = makeGradientCanvas(16, 16);
  const defaults = { ...(filter.defaults ?? {}) } as Record<string, unknown>;
  const palette = defaults.palette as Record<string, unknown> | undefined;
  const output = filter.func(source, {
    ...defaults,
    palette: {
      ...palette,
      options: {
        ...((palette?.options as Record<string, unknown> | undefined) ?? {}),
        colors,
        colorDistanceAlgorithm: "RGB",
      },
    },
    _linearize: false,
    _webglAcceleration: true,
  }) as HTMLCanvasElement;
  const data = output
    .getContext("2d", { willReadFrequently: true })
    ?.getImageData(0, 0, output.width, output.height).data;
  if (!data) return { ok: false, reason: "Quantize readback failed" };

  const allowed = new Set(colors.map((c) => `${c[0]},${c[1]},${c[2]}`));
  const seen = new Set<string>();
  for (let i = 0; i < data.length; i += 4) seen.add(`${data[i]},${data[i + 1]},${data[i + 2]}`);
  const strays = [...seen].filter((c) => !allowed.has(c));
  if (strays.length > 0) {
    return {
      ok: false,
      reason: `Quantize emitted non-palette colors: ${strays.slice(0, 3).join(" | ")}`,
    };
  }
  // A shader that collapsed to one colour would also be "a subset".
  if (seen.size < 2) return { ok: false, reason: `Quantize collapsed to ${seen.size} color(s)` };
  return { ok: true };
};

// The four screen angles are the entire point of CMYK halftoning — they're what
// stops the separations moiring. cmykHalftone is requiresGL, so
// filterOptionConformance (the only thing that sweeps RANGE options) skips it,
// and the gl-smoke enum sweep doesn't touch RANGE at all: swap angleY and angleK
// and every test passes. Assert each angle independently reaches the shader.
export const runCmykAngles = (): { ok: true } | { ok: false; reason: string } => {
  const filter = filterIndex["CMYK Halftone"];
  if (!filter) return { ok: false, reason: "CMYK Halftone not in registry" };
  const render = (over: Record<string, unknown>): Uint8ClampedArray | null => {
    const source = makeGradientCanvas(32, 32);
    const output = filter.func(source, {
      ...(filter.defaults ?? {}),
      ...over,
      _linearize: false,
      _webglAcceleration: true,
    }) as HTMLCanvasElement;
    return (
      output
        .getContext("2d", { willReadFrequently: true })
        ?.getImageData(0, 0, output.width, output.height).data ?? null
    );
  };
  const differs = (a: Uint8ClampedArray, b: Uint8ClampedArray) => {
    for (let i = 0; i < a.length; i += 4) {
      if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]) return true;
    }
    return false;
  };

  const base = render({});
  if (!base) return { ok: false, reason: "CMYK readback failed" };
  // Rotating any one screen must change the print. If it doesn't, that angle
  // isn't wired to its separation.
  for (const angle of ["angleC", "angleM", "angleY", "angleK"]) {
    const rotated = render({ [angle]: 30 });
    if (!rotated) return { ok: false, reason: `CMYK readback failed for ${angle}` };
    if (!differs(base, rotated)) {
      return {
        ok: false,
        reason: `${angle} has no effect on output — not reaching its separation`,
      };
    }
  }
  // ...and each must be independent: rotating C only must not equal rotating K
  // only, which is what a copy-pasted uniform upload would give.
  const c = render({ angleC: 30 });
  const k = render({ angleK: 30 });
  if (c && k && !differs(c, k)) {
    return {
      ok: false,
      reason: "angleC and angleK produce identical output — likely the same uniform",
    };
  }
  return { ok: true };
};

// Median Cut ships both backends: the shader when WebGL2 is available, and a JS
// nearestColor loop otherwise. They build the same palette and then answer the
// same question — which palette entry is closest — so they must agree. Nothing
// compared them, and a shader searching in linear space while the JS searches
// sRGB would just look like slightly different colours on machines without
// WebGL2.
//
// (The MAX_PALETTE=32 gate can't actually be crossed — the levels RANGE also
// tops out at 32 — so the backend split is driven by GL availability alone.)
/** A masked filter must look the same with and without WebGL. */
export const runMaskBackendAgreement = (): { ok: true } | { ok: false; reason: string } => {
  const before = makeGradientCanvas(24, 24);
  const after = filterIndex.Invert.func(before, {
    ...(filterIndex.Invert.defaults ?? {}),
    _webglAcceleration: false,
  }) as HTMLCanvasElement;
  const masks: FilterMask[] = [
    { by: "dark", at: 0.4, soft: 0.2 },
    { by: "light", at: 0.6, soft: 0 },
    { by: "color", at: 0.2, soft: 0.1, color: [255, 0, 0] },
    { by: "color", at: 0.2, soft: 0.1, color: [255, 0, 0], invert: true },
  ];
  for (const linearLight of [true, false])
    for (const mask of [...masks, undefined]) {
      if (!mask && !linearLight) continue;
      const [gpu, cpu] = [true, false].map((webgl) =>
        mixWithInput(before, after, { strength: 0.7, ...(mask && { mask }), linearLight }, webgl)
          .getContext("2d")
          ?.getImageData(0, 0, 24, 24),
      );
      if (!gpu || !cpu) return { ok: false, reason: `No picture for the ${mask?.by} mask` };
      const off = gpu.data.findIndex((value, index) => Math.abs(value - cpu.data[index]) > 2);
      if (off >= 0)
        return {
          ok: false,
          reason: `${JSON.stringify(mask)} differs at ${off}: gl=${gpu.data[off]} cpu=${cpu.data[off]}`,
        };
    }
  return { ok: true };
};

const AGREE_SIZE = 24;
const pixelsOf = (canvas: { getContext: unknown }) =>
  (canvas as HTMLCanvasElement)
    .getContext("2d", { willReadFrequently: true })!
    .getImageData(0, 0, AGREE_SIZE, AGREE_SIZE).data;
type AgreeStep = { id: string; filter: string; area?: FilterArea; branch?: FilterBranch };
const PLAIN = { linearize: false, wasmAcceleration: false, webglAcceleration: false };
const withPlainOptions = (steps: AgreeStep[]) =>
  steps.map((step) => {
    const options: Record<string, unknown> = { ...filterIndex[step.filter].defaults };
    delete options.palette;
    return { ...step, options: { ...options, _webglAcceleration: false } };
  });
const findDifference = (name: string, pixels: Uint8ClampedArray, expected: Uint8ClampedArray) => {
  const off = expected.findIndex((value, index) => Math.abs(value - pixels[index]) > 1);
  return off < 0 ? null : `${name} differs at ${off}: ${pixels[off]}, not ${expected[off]}`;
};

/** Runs a chain on the page and in the worker, whole and from its second filter on. */
const runEverywhere = async (source: HTMLCanvasElement, steps: AgreeStep[]) => {
  const size = AGREE_SIZE;
  const chain = withPlainOptions(steps);
  const run = (from: HTMLCanvasElement, startIndex: number, retainStepCanvases: boolean) =>
    runFilterChain(from, chain, PLAIN, { startIndex, source, retainStepCanvases });
  const inWorker = (from: Uint8ClampedArray, startIndex: number) =>
    workerRPC({
      imageData: from.slice().buffer,
      sourceData: pixelsOf(source).slice().buffer,
      width: size,
      height: size,
      chain: chain.slice(startIndex).map(({ filter, ...step }) => ({
        ...step,
        filterName: filter,
        displayName: filter,
      })),
      frameIndex: 0,
      isAnimating: false,
      ...PLAIN,
      convertGrayscale: false,
      prevOutputs: {},
      prevInputs: {},
      emaMaps: {},
      degaussFrame: -2147483648,
    }).then((result) => new Uint8ClampedArray(result.imageData));

  const whole = await run(source, 0, true);
  const expected = pixelsOf(whole.canvas).slice();
  const base = whole.steps[0].canvas as HTMLCanvasElement;
  const others: [string, Uint8ClampedArray][] = [
    ["without kept steps", pixelsOf((await run(source, 0, false)).canvas)],
    ["resumed", pixelsOf((await run(base, 1, true)).canvas)],
    ["worker", await inWorker(pixelsOf(source), 0)],
    ["worker, resumed", await inWorker(pixelsOf(base), 1)],
  ];
  const differences = others.map(([name, pixels]) => findDifference(name, pixels, expected));
  return { expected, base, difference: differences.find((one) => one !== null) ?? null };
};

/**
 * The page and the worker must lay areas the same, also when the filters before are not run again,
 * and must leave the rest of the picture alone.
 */
export const runAreaAgreement = async (): Promise<{ ok: true } | { ok: false; reason: string }> => {
  const across = (y: number, more: Partial<FilterArea> = {}): FilterArea => ({
    id: String(y),
    strokes: [{ size: 0.25, points: [0, y, 1, y] }],
    ...more,
  });
  const [low, high] = [across(0.75), across(0.25, { opacity: 0.5 })];
  const { expected, base, difference } = await runEverywhere(
    makeGradientCanvas(AGREE_SIZE, AGREE_SIZE),
    [
      { id: "base", filter: "Grayscale" },
      { id: "low-1", filter: "Invert", area: low },
      { id: "low-2", filter: "Grayscale", area: low },
      { id: "high", filter: "Invert", area: high },
    ],
  );
  if (difference) return { ok: false, reason: difference };
  // The middle row is in no area, and the lower one is.
  const row = (data: Uint8ClampedArray, y: number) =>
    data.slice(y * AGREE_SIZE * 4, (y + 1) * AGREE_SIZE * 4).join();
  const plain = pixelsOf(base);
  if (row(expected, 12) !== row(plain, 12)) return { ok: false, reason: "Changed outside an area" };
  if (row(expected, 18) === row(plain, 18)) return { ok: false, reason: "No change in an area" };
  return { ok: true };
};

/** A branch must come out as if its two lines had been run apart and blended by hand. */
export const runBranchAgreement = async (): Promise<
  { ok: true } | { ok: false; reason: string }
> => {
  const source = makeGradientCanvas(AGREE_SIZE, AGREE_SIZE);
  const apart = async (from: HTMLCanvasElement, ...names: string[]) =>
    (
      await runFilterChain(
        from,
        withPlainOptions(names.map((filter, index) => ({ id: String(index), filter }))),
        PLAIN,
      )
    ).canvas as HTMLCanvasElement;
  const blend = (before: HTMLCanvasElement, after: HTMLCanvasElement, how: string) => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = AGREE_SIZE;
    const context = canvas.getContext("2d")!;
    context.drawImage(before, 0, 0);
    context.globalCompositeOperation = how as GlobalCompositeOperation;
    context.drawImage(after, 0, 0);
    return canvas;
  };
  /** Counted out, as canvases round what is half transparent in ways of their own. */
  const halfOf = (one: HTMLCanvasElement, other: HTMLCanvasElement) => {
    const canvas = blend(one, one, "source-over");
    const [a, b] = [pixelsOf(one), pixelsOf(other)];
    canvas.getContext("2d")!.putImageData(
      new ImageData(
        Uint8ClampedArray.from(a, (value, i) => (value + b[i]!) / 2),
        AGREE_SIZE,
        AGREE_SIZE,
      ),
      0,
      0,
    );
    return canvas;
  };
  const sepia = await apart(source, "Sepia");
  const main = await apart(sepia, "Posterize");
  const cases: [string, FilterBranch, HTMLCanvasElement][] = [
    [
      "beside one",
      { id: "b", beside: 1, blend: "difference" },
      blend(main, await apart(sepia, "Invert", "Grayscale"), "difference"),
    ],
    [
      "in a row, at half strength",
      { id: "b", mix: { strength: 0.5 } },
      halfOf(main, await apart(main, "Invert", "Grayscale")),
    ],
    [
      "from the original",
      { id: "b", from: "source", blend: "screen" },
      blend(main, await apart(source, "Invert", "Grayscale"), "screen"),
    ],
  ];
  for (const [name, branch, joined] of cases) {
    const last = pixelsOf(await apart(joined, "Invert"));
    const { expected, difference } = await runEverywhere(source, [
      { id: "0", filter: "Sepia" },
      { id: "1", filter: "Posterize" },
      { id: "2", filter: "Invert", branch },
      { id: "3", filter: "Grayscale", branch },
      { id: "4", filter: "Invert" },
    ]);
    const reason = difference ?? findDifference("the chain", expected, last);
    if (reason) return { ok: false, reason: `${name}: ${reason}` };
  }
  // Two from one place start alike, also when what ran beside them is off.
  const two = await runFilterChain(
    source,
    withPlainOptions([
      { id: "0", filter: "Sepia" },
      { id: "1", filter: "Posterize" },
      { id: "2", filter: "Invert", branch: { id: "b", beside: 1 } },
      { id: "3", filter: "Grayscale", branch: { id: "c", beside: 1 } },
    ]).map((step) => ({ ...step, enabled: step.id !== "1" })),
    PLAIN,
  );
  const reason = findDifference(
    "the second branch",
    pixelsOf(two.canvas),
    pixelsOf(await apart(sepia, "Grayscale")),
  );
  if (reason) return { ok: false, reason };
  return { ok: true };
};

/** The default palettes of color adjustments must not take levels away. */
export const runDefaultPalettesKeepLevels = (): { ok: true } | { ok: false; reason: string } => {
  const source = document.createElement("canvas");
  source.width = source.height = 24;
  const ramp = source.getContext("2d")!;
  for (let x = 0; x < 24; x += 1) {
    ramp.fillStyle = `rgb(${x * 11}, ${x * 11}, ${x * 11})`;
    ramp.fillRect(x, 0, 1, 24);
  }
  const levelsAfter = (name: string) => {
    const output = filterIndex[name].func(source, filterIndex[name].defaults) as HTMLCanvasElement;
    const { data } = output.getContext("2d")!.getImageData(0, 0, 24, 24);
    return new Set(data.filter((_, i) => i % 4 === 0)).size;
  };
  const neutral = levelsAfter("Brightness/Contrast");
  if (neutral < 20) return { ok: false, reason: `Brightness/Contrast leaves ${neutral} levels` };
  const poster = levelsAfter("Posterize");
  if (poster !== 4) return { ok: false, reason: `Posterize to 4 gives ${poster} levels` };
  return { ok: true };
};

export const runMedianCutBackendAgreement = (): { ok: true } | { ok: false; reason: string } => {
  const filter = filterIndex["Median Cut"];
  if (!filter) return { ok: false, reason: "Median Cut not in registry" };
  const render = (webgl: boolean, levels: number): Uint8ClampedArray | null => {
    const source = makeGradientCanvas(24, 24);
    const output = filter.func(source, {
      ...(filter.defaults ?? {}),
      levels,
      sampleRate: 1,
      _linearize: false,
      _webglAcceleration: webgl,
    }) as HTMLCanvasElement;
    return (
      output
        .getContext("2d", { willReadFrequently: true })
        ?.getImageData(0, 0, output.width, output.height).data ?? null
    );
  };

  for (const levels of [7, 8, 13]) {
    const gpu = render(true, levels);
    const cpu = render(false, levels);
    if (!gpu || !cpu)
      return { ok: false, reason: `Median Cut readback failed at ${levels} colors` };

    let mismatched = 0;
    let firstExample = "";
    const cpuColors = new Set<string>();
    for (let i = 0; i < cpu.length; i += 4) {
      cpuColors.add(`${cpu[i]},${cpu[i + 1]},${cpu[i + 2]}`);
      if (gpu[i] !== cpu[i] || gpu[i + 1] !== cpu[i + 1] || gpu[i + 2] !== cpu[i + 2]) {
        mismatched += 1;
        if (!firstExample) {
          const p = i / 4;
          firstExample = `px ${p % 24},${Math.floor(p / 24)}: gl=${gpu[i]},${gpu[i + 1]},${gpu[i + 2]} cpu=${cpu[i]},${cpu[i + 1]},${cpu[i + 2]}`;
        }
      }
    }
    if (cpuColors.size > levels) {
      return {
        ok: false,
        reason: `Median Cut emitted ${cpuColors.size} colors for a ${levels}-color maximum`,
      };
    }
    if (mismatched > 0) {
      return {
        ok: false,
        reason: `Median Cut backends disagree at ${levels} colors on ${mismatched} px — ${firstExample}`,
      };
    }
    // Guard the guard: if the GL path silently fell back to JS, both renders
    // would be the JS one and agreement would be meaningless.
    const changed = cpu.some((v, i) => i % 4 !== 3 && v !== 0);
    if (!changed)
      return { ok: false, reason: `Median Cut produced an empty render at ${levels} colors` };
  }
  return { ok: true };
};

// Triangle dither used to seed its TPDF noise from Math.random(), so the same
// still rendered differently every time and nothing could pin it. Now that the
// seed is derived, assert the three things that buys us: reproducibility, that
// the seed actually reaches the shader, and that it still quantises.
export const runTriangleDitherSeed = (): { ok: true } | { ok: false; reason: string } => {
  const filter = filterIndex["Triangle dither"];
  if (!filter) return { ok: false, reason: "Triangle dither not in registry" };
  const render = (over: Record<string, unknown>): Uint8ClampedArray | null => {
    const source = makeGradientCanvas(16, 16);
    const output = filter.func(source, {
      ...(filter.defaults ?? {}),
      ...over,
      _linearize: false,
      _webglAcceleration: true,
    }) as HTMLCanvasElement;
    return (
      output
        .getContext("2d", { willReadFrequently: true })
        ?.getImageData(0, 0, output.width, output.height).data ?? null
    );
  };
  const same = (a: Uint8ClampedArray, b: Uint8ClampedArray) => {
    for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
    return true;
  };

  const a = render({ seed: 42 });
  const b = render({ seed: 42 });
  const c = render({ seed: 7 });
  if (!a || !b || !c) return { ok: false, reason: "Triangle dither readback failed" };

  if (!same(a, b))
    return { ok: false, reason: "same seed rendered differently — noise is not reproducible" };
  if (same(a, c)) return { ok: false, reason: "seed has no effect on the noise" };

  // Default palette is nearest levels=2, so this must come out 1-bit per
  // channel. If it doesn't, the shader quantise stage isn't running and we're
  // just adding noise to the image.
  const values = new Set<number>();
  for (let i = 0; i < a.length; i += 4) {
    values.add(a[i]);
    values.add(a[i + 1]);
    values.add(a[i + 2]);
  }
  const binary = [...values].every((v) => v === 0 || v === 255);
  if (!binary) {
    return { ok: false, reason: `levels=2 did not quantise: got ${[...values].slice(0, 6)}` };
  }
  if (values.size < 2) return { ok: false, reason: "output collapsed to a single value" };

  // animateNoise must vary with the frame, or video stops shimmering.
  const f0 = render({ seed: 42, animateNoise: true, _frameIndex: 0 });
  const f1 = render({ seed: 42, animateNoise: true, _frameIndex: 1 });
  if (f0 && f1 && same(f0, f1)) {
    return { ok: false, reason: "animateNoise on: frame 0 and 1 are identical" };
  }
  // ...and must not, when it's off.
  const s0 = render({ seed: 42, animateNoise: false, _frameIndex: 0 });
  const s1 = render({ seed: 42, animateNoise: false, _frameIndex: 5 });
  if (s0 && s1 && !same(s0, s1)) {
    return { ok: false, reason: "animateNoise off: output still changed with the frame" };
  }
  return { ok: true };
};

// Halftone ships a live JS compositing fallback (used whenever WebGL2 is
// unavailable) alongside its shader. The jsdom smoke sweep skips the filter
// outright — "uses canvas compositing not supported in jsdom" — so gl-smoke
// covers the shader's liveness and the JS path is covered by nothing at all.
// That's the same shape as the error-diffusion WASM gap: the path a user without
// WebGL2 actually gets, asserted nowhere.
//
// The two can't be compared pixel-for-pixel — one rasterises dots in a shader,
// the other draws canvas arcs with a screen composite — so this asserts the JS
// path is alive and produces a comparable image rather than demanding equality.
export const runHalftoneBackends = (): { ok: true } | { ok: false; reason: string } => {
  const filter = filterIndex.Halftone;
  if (!filter) return { ok: false, reason: "Halftone not in registry" };
  const W = 64;
  const H = 64;
  const render = (webgl: boolean, over: Record<string, unknown> = {}): Uint8ClampedArray | null => {
    const source = makeGradientCanvas(W, H);
    const output = filter.func(source, {
      ...(filter.defaults ?? {}),
      ...over,
      _linearize: false,
      _webglAcceleration: webgl,
    }) as HTMLCanvasElement;
    return (
      output.getContext("2d", { willReadFrequently: true })?.getImageData(0, 0, W, H).data ?? null
    );
  };
  const meanLuma = (d: Uint8ClampedArray) => {
    let sum = 0;
    for (let i = 0; i < d.length; i += 4) sum += d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
    return sum / (d.length / 4);
  };

  const gl = render(true);
  const js = render(false);
  if (!gl || !js) return { ok: false, reason: "Halftone readback failed" };

  for (const { name, width, height, input, options, linear, check } of halftoneSamples()) {
    const source = document.createElement("canvas");
    source.width = width;
    source.height = height;
    source.getContext("2d")!.putImageData(new ImageData(input, width, height), 0, 0);
    for (const webgl of [false, true]) {
      const out = filter.func(source, {
        ...filter.defaults,
        ...options,
        _linearize: linear,
        _webglAcceleration: webgl,
      }) as HTMLCanvasElement;
      const reason = check(out.getContext("2d")!.getImageData(0, 0, width, height).data);
      if (reason)
        return { ok: false, reason: `Halftone ${webgl ? "GL" : "CPU"} ${name} ${reason}` };
    }
  }
  // A transparent CSS background must not become opaque black on the GPU.
  const clear = render(true, { background: "transparent", sizeMultiplier: 0 });
  if (!clear || clear.some((v, i) => i % 4 === 3 && v !== 0))
    return { ok: false, reason: "Halftone lost transparent background" };

  // The JS path must actually draw something. Blank output here would mean the
  // compositing fallback is broken and nobody would know.
  const jsMean = meanLuma(js);
  const glMean = meanLuma(gl);
  if (jsMean < 1)
    return {
      ok: false,
      reason: `JS fallback rendered a blank image (mean luma ${jsMean.toFixed(2)})`,
    };
  if (glMean < 1)
    return { ok: false, reason: `GL path rendered a blank image (mean luma ${glMean.toFixed(2)})` };

  // ...and it must be recognisably the same picture. The two rasterise dots
  // differently — shader coverage vs canvas arcs with a screen composite — so
  // they will never match pixel-for-pixel. Measured 1.18x (gl 68.8, js 81.1) on
  // this fixture; 1.5x leaves room for antialiasing without sleeping through a
  // backend that's drawing something else entirely.
  const ratio = Math.max(jsMean, glMean) / Math.max(1, Math.min(jsMean, glMean));
  if (ratio > 1.5) {
    return {
      ok: false,
      reason: `Halftone backends diverge: mean luma gl=${glMean.toFixed(1)} js=${jsMean.toFixed(1)} (${ratio.toFixed(2)}x)`,
    };
  }

  // Both must respond to the grid size — it's the filter's headline control.
  for (const [label, data] of [
    ["gl", render(true, { size: 24 })],
    ["js", render(false, { size: 24 })],
  ] as const) {
    if (!data) return { ok: false, reason: `Halftone ${label} readback failed at size=24` };
    const base = label === "gl" ? gl : js;
    let changed = false;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] !== base[i] || data[i + 1] !== base[i + 1] || data[i + 2] !== base[i + 2]) {
        changed = true;
        break;
      }
    }
    if (!changed) return { ok: false, reason: `Halftone ${label}: size has no effect on output` };
  }

  console.log(
    `halftone: gl mean luma ${glMean.toFixed(1)}, js ${jsMean.toFixed(1)} (${ratio.toFixed(2)}x)`,
  );
  return { ok: true };
};

// Plan 002 (gamma-correct pipeline) wired `_linearize` into a specific set of
// filters, on the argument that sRGB maths is biased dark — avg(0,255) is 128
// where the perceptual midpoint is 188. Nothing asserts the flag has any effect:
// gl-smoke renders every filter with _linearize:true but only checks alpha and
// peak luma, so a filter that accepts the option and ignores it is
// indistinguishable from one that honours it. If the flag is dead for any of
// them, the pipeline is silently a no-op there.
//
// Every one of these does real colour maths, so linearising first must change
// the result. Runs in the browser because several are requiresGL.
// Fine-grained mid-tone detail. Getting this fixture right took four attempts,
// and every failure looked exactly like a bug in a filter — worth recording, because
// the next person to extend this sweep will hit the same wall:
//
//  - makeGradientCanvas is broad flat bands plus a 245/10 checker. Convolutions
//    are identity on flat regions (kernel sums to 1) and clamp to 0/255 at the
//    extremes in BOTH spaces, so nothing differs.
//  - A linear ramp is worse: a sharpen kernel is a discrete Laplacian, exactly
//    zero on a linear gradient — the input sits in the kernel's null space.
//  - A smooth low-frequency sinusoid is worse still for the DEFAULT kernel,
//    which is GAUSSIAN_3X3 (the ENUM's first *option* is Sharpen; its `default:`
//    is Gaussian). A 3x3 blur barely moves a 32px-period wave, so the two spaces
//    agree to under 1 LSB and round to identical.
//
// What actually discriminates: high-frequency detail in mid-tones. Neighbouring
// pixels far apart in value make a 3x3 kernel do real averaging, mid-tones keep
// everything off the clamps, and averaging is exactly where the two spaces
// diverge — which is plan 002's own argument (sRGB avg(0,255) = 128, but the
// perceptual midpoint is 188).
// Registry keys are `filter.name`, not the module filename. Watch out: there IS
// a separate "Sharpen" filter (sharpen.ts, an unsharp mask) that has nothing to
// do with convolve.ts and doesn't support linearize — testing that one instead
// produced a convincing "Sharpen=0" that meant nothing.
//
// `opts` forces each filter to actually do colour maths. Several ship identity
// defaults (Brightness/Contrast is brightness 0 / contrast 0 / gamma 1; Levels is
// 0..255 with gamma 1), and an identity transform is unaffected by the space it
// runs in — so testing them at their defaults would measure nothing.
const LINEARIZE_AWARE: {
  name: string;
  opts?: Record<string, unknown>;
  why?: string;
  knownDead?: string;
}[] = [
  { name: "Binarize" },
  { name: "Brightness/Contrast", opts: { brightness: 10, contrast: 15 } },
  { name: "Convolve" },
  { name: "Floyd-Steinberg" },
  { name: "Grayscale" },
  // Halftone's GL path now honours _linearize: it block-averages each cell (a
  // stride sample of the whole cell) and, under _linearize, averages in linear
  // light and quantises in sRGB to match the JS path — so the toggle changes the
  // dot tone under WebGL2 as it does on CPU. (Previously pinned knownDead when
  // the GL path point-sampled the cell centre in gamma.)
  { name: "Halftone" },
  { name: "Levels", opts: { gamma: 1.6 } },
  { name: "N-Candidate" },
  { name: "Ordered" },
  // Pixelate mixes the pixels of a block in linear light.
  { name: "Pixelate" },
  { name: "Quantize" },
  { name: "Random" },
  { name: "Riemersma" },
];

export const runLinearizeIsLive = (): { ok: true } | { ok: false; reason: string } => {
  const dead: string[] = [];
  const missing: string[] = [];
  const counts: string[] = [];
  const revived: string[] = [];

  for (const { name, opts, knownDead } of LINEARIZE_AWARE) {
    const filter = filterIndex[name];
    if (!filter) {
      missing.push(name);
      continue;
    }
    const render = (linearize: boolean): Uint8ClampedArray | null => {
      const source = makeSmoothRamp(32, 32);
      const options = {
        ...(filter.defaults ?? {}),
        ...shaderValidationOverrides(name, (filter.defaults ?? {}) as Record<string, unknown>),
        ...(opts ?? {}),
        _linearize: linearize,
        _webglAcceleration: true,
      };
      const output = filter.func(source, options) as HTMLCanvasElement;
      return (
        output.getContext("2d", { willReadFrequently: true })?.getImageData(0, 0, 32, 32).data ??
        null
      );
    };
    const off = render(false);
    const on = render(true);
    if (!off || !on) {
      dead.push(`${name}(readback failed)`);
      continue;
    }
    let changed = 0;
    for (let i = 0; i < off.length; i += 4) {
      if (off[i] !== on[i] || off[i + 1] !== on[i + 1] || off[i + 2] !== on[i + 2]) changed += 1;
    }
    counts.push(`${name}=${changed}`);
    if (knownDead) {
      // Assert it's STILL dead, so a fix trips this and prompts an update rather
      // than silently leaving a stale exclusion behind.
      if (changed !== 0) {
        revived.push(`${name} (${knownDead}) now honours _linearize — remove the knownDead pin`);
      }
      continue;
    }
    if (changed === 0) dead.push(name);
  }

  if (missing.length > 0) {
    return { ok: false, reason: `not in registry (renamed?): ${missing.join(", ")}` };
  }
  if (revived.length > 0) {
    return { ok: false, reason: revived.join("; ") };
  }
  if (dead.length > 0) {
    return {
      ok: false,
      reason: `_linearize has no effect on: ${dead.join(", ")} — the gamma-correct path is a no-op there. changed-px per filter: ${counts.join(" ")}`,
    };
  }
  return { ok: true };
};

export const runOrderedPaletteLevels = (): { ok: true } | { ok: false; reason: string } => {
  const filter = filterIndex.Ordered;
  const render = (levels: number): Uint8ClampedArray | null => {
    const source = makeGradientCanvas(16, 16);
    const defaults = { ...(filter.defaults ?? {}) } as Record<string, unknown>;
    const basePalette = defaults.palette as Record<string, unknown>;
    const output = filter.func(source, {
      ...defaults,
      palette: {
        ...basePalette,
        options: {
          ...((basePalette.options as Record<string, unknown>) ?? {}),
          levels,
        },
      },
      _linearize: false,
      _webglAcceleration: true,
    }) as HTMLCanvasElement;
    const context = output.getContext("2d", { willReadFrequently: true });
    return context?.getImageData(0, 0, output.width, output.height).data ?? null;
  };

  const binary = render(2);
  const expanded = render(32);
  if (!binary || !expanded) return { ok: false, reason: "Ordered palette-level readback failed" };
  const binaryChannels = new Set<number>();
  const expandedChannels = new Set<number>();
  let changed = 0;
  for (let i = 0; i < binary.length; i += 4) {
    for (let channel = 0; channel < 3; channel += 1) {
      binaryChannels.add(binary[i + channel]);
      expandedChannels.add(expanded[i + channel]);
      if (binary[i + channel] !== expanded[i + channel]) changed += 1;
    }
  }
  const binaryOnly = [...binaryChannels].every((value) => value === 0 || value === 255);
  if (!binaryOnly || expandedChannels.size <= binaryChannels.size || changed === 0) {
    return {
      ok: false,
      reason: `Nearest levels ignored: binary=${[...binaryChannels]} expanded=${[...expandedChannels]} changed=${changed}`,
    };
  }
  return { ok: true };
};

/** A pattern of a few colors must keep the light of a gray ramp, not turn half of it into one color. */
export const runOrderedPaletteTones = (): { ok: true } | { ok: false; reason: string } => {
  const filter = filterIndex.Ordered;
  if (!filter) return { ok: false, reason: "Ordered not in registry" };
  const light = (value: number) => ((value / 255 + 0.055) / 1.055) ** 2.4;
  // An algorithm that the shader does not know would show plain levels instead of the colors.
  const cases = ["RGB", "RGB_APPROX", "HSV", "LAB", "OKLAB"].flatMap((algorithm) =>
    [true, false].map((linearize) => ({ algorithm, linearize })),
  );
  for (const { algorithm, linearize } of cases) {
    const seen: number[] = [];
    for (const gray of [40, 90, 140, 190]) {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 64;
      const context = canvas.getContext("2d");
      if (!context) return { ok: false, reason: "2d context unavailable" };
      context.fillStyle = `rgb(${gray}, ${gray}, ${gray})`;
      context.fillRect(0, 0, 64, 64);
      const colors = [0, 85, 170, 255].map((value) => [value, value, value, 255]);
      const output = filter.func(canvas, {
        ...filter.defaults,
        thresholdMap: "BAYER_8X8",
        palette: { ...user, options: { colors, colorDistanceAlgorithm: algorithm } },
        _linearize: linearize,
        _webglAcceleration: true,
      }) as HTMLCanvasElement;
      const data = output.getContext("2d")?.getImageData(0, 0, 64, 64).data;
      if (!data) return { ok: false, reason: "Ordered readback failed" };
      let total = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i] % 85 !== 0) {
          return { ok: false, reason: `${algorithm} gave ${data[i]}, which is not in the palette` };
        }
        total += linearize ? light(data[i]) : data[i] / 255;
      }
      const mean = total / (data.length / 4);
      const wanted = linearize ? light(gray) : gray / 255;
      if (Math.abs(mean - wanted) > 0.03) {
        return {
          ok: false,
          reason: `gray ${gray} came out as ${mean.toFixed(3)} instead of ${wanted.toFixed(3)} (${algorithm}, linearize ${linearize})`,
        };
      }
      seen.push(mean);
    }
    if (seen.some((value, index) => index > 0 && value <= seen[index - 1]!)) {
      return { ok: false, reason: `the ramp does not rise: ${seen.join(", ")}` };
    }
  }
  return { ok: true };
};

/** The GPU must choose the same colors as the CPU, for every way to measure them. */
export const runPaletteBackendAgreement = (): { ok: true } | { ok: false; reason: string } => {
  const source = document.createElement("canvas");
  source.width = 96;
  source.height = 64;
  const context = source.getContext("2d");
  if (!context) return { ok: false, reason: "2d context unavailable" };
  // These shaders match levels directly, before the final RGBA8 target.
  // A single level is black. Every other channel must land on a legal ink,
  // including the rounded middle ink of an odd-sized palette.
  context.fillStyle = "rgb(128,128,128)";
  context.fillRect(0, 0, 96, 64);
  for (const name of [
    "Camera Shake",
    "Frequency Filter",
    "CRT Degauss",
    "Mirror",
    "Scanline",
    "Motion Blur",
    "rgbStripe",
    "Sharpen",
    "Mode 7",
    "Projection film",
    "Risograph",
    "Lens distortion",
    "Pinch",
    "Spectrogram",
    "LCD Display",
    "Edge Glow",
    "Scan Line Shift",
    "Spherize",
    "Liquify",
    "Displace",
    "CRC Stripe Reject",
    "Relief Map",
  ]) {
    const filter = filterIndex[name];
    for (const levels of [1, 15, 67]) {
      const inks = new Set(
        Array.from({ length: levels }, (_, i) => Math.round((i * 255) / Math.max(1, levels - 1))),
      );
      const drawn = filter.func(source, {
        ...filter.defaults,
        _webglAcceleration: true,
        _frameIndex: 7,
        _crtBurstFrame: 2,
        _chainIndex: 73,
        // The CRT optionally blurs the already quantized phosphors.
        ...(name === "rgbStripe" ? { blur: false } : {}),
        palette: { ...nearest, options: { levels } },
      }) as HTMLCanvasElement;
      const data = drawn.getContext("2d")!.getImageData(0, 0, 96, 64).data;
      const wrong = data.find((byte, i) => i % 4 !== 3 && data[i | 3] === 255 && !inks.has(byte));
      if (wrong !== undefined)
        return { ok: false, reason: `${name} emitted ${wrong} with palette size ${levels}` };
    }
  }
  const noise = context.createImageData(96, 64);
  for (let i = 0; i < noise.data.length; i += 1) {
    noise.data[i] = i % 4 === 3 ? 255 : (Math.imul(i + 1, 2654435761) >>> 11) & 255;
  }
  context.putImageData(noise, 0, 0);
  const colors = THEMES.CGA;
  for (const algorithm of ["RGB", "RGB_APPROX", "HSV", "LAB", "OKLAB"]) {
    const palette = { ...user, options: { colors, colorDistanceAlgorithm: algorithm } };
    const matched = renderColorsGL(source, 96, 64, colors, algorithm);
    const pixels = matched?.getContext("2d")?.getImageData(0, 0, 96, 64).data;
    const input = source.getContext("2d")?.getImageData(0, 0, 96, 64).data;
    if (!pixels || !input) return { ok: false, reason: `${algorithm}: no picture` };
    const expected = new Uint8ClampedArray(input.length);
    applyPaletteToBuffer(input, expected, 96, 64, palette, true);
    for (let i = 0; i < pixels.length; i += 4) {
      const at = (data: ArrayLike<number>) => [data[i]!, data[i + 1]!, data[i + 2]!, 255];
      if (
        !colors.some((c) => c[0] === pixels[i] && c[1] === pixels[i + 1] && c[2] === pixels[i + 2])
      )
        return { ok: false, reason: algorithm + " emitted a non-palette swatch" };
      // Colors equally far from two of the palette can go either way.
      const more =
        colorDistance(at(input), at(pixels), algorithm) -
        colorDistance(at(input), at(expected), algorithm);
      const scale = colorDistance([0, 0, 0, 255], [255, 255, 255, 255], algorithm);
      if (Math.abs(more) > scale * 1e-5) {
        return { ok: false, reason: `${algorithm}: ${at(input)} became ${at(pixels)}` };
      }
    }
  }
  return { ok: true };
};
