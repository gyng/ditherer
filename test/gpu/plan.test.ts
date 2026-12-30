// @vitest-environment node
import { expect, it } from "vitest";
import { filterIndex, getFilterHistory } from "../../packages/ditherer-filters/src/filters";
import { planChain } from "../../packages/ditherer-filters/src/gpu/chain";
import { diffusionKernels } from "../../packages/ditherer-filters/src/gpu/diffusion";
import { mixedSpans } from "../../packages/ditherer-filters/src/gpu/route";
import { supported } from "../../packages/ditherer-filters/src/gpu/registry";
import { THEMES } from "../../packages/ditherer-filters/src/palettes/user";
import { user } from "../../packages/ditherer-filters/src/palettes";
import { BRANCH_BLENDS } from "../../packages/ditherer-filters/src/utils/branch";
import type {
  WorkerChainEntry,
  WorkerFilterRequest,
} from "../../packages/ditherer-filters/src/workers/types";
import { serializeOptions } from "../../src/utils/serializeOptions";

function entry(name: string, options: Record<string, unknown> = {}): WorkerChainEntry {
  return {
    id: name,
    displayName: name,
    filterName: name,
    options: { ...filterIndex[name].defaults, ...options },
  };
}

function request(...chain: WorkerChainEntry[]): WorkerFilterRequest {
  const width = 641,
    height = 359;
  return {
    width,
    height,
    imageData: new ArrayBuffer(width * height * 4),
    chain,
    frameIndex: 3,
    degaussFrame: -2147483648,
    isAnimating: true,
    stepOutputs: false,
    webgpu: true,
    webglAcceleration: true,
    wasmAcceleration: true,
    linearize: false,
    convertGrayscale: false,
    prevInputs: {},
    prevOutputs: {},
    emaMaps: {},
  };
}

// A filter can work in a direct benchmark yet fail in playback if a palette
// or a default changes when it crosses the worker boundary.
it("preserves the rendering plan, history requirements and preview through worker serialization", () => {
  const frame = request();
  const pixels = new Uint8Array(frame.imageData);
  for (let i = 0; i < pixels.length; i++) pixels[i] = i % 4 === 3 ? 255 : (i * 73 + (i >> 7)) & 255;
  for (const name of supported) {
    const step = entry(
      name,
      diffusionKernels.has(name)
        ? { serpentine: false }
        : name === "Riemersma"
          ? { errorStrength: 0 }
          : name === "Glitch"
            ? { format: "IMAGE_BMP" }
            : {},
    );
    if (name === "CRT Degauss") step.options = { ...step.options, _crtBurstFrame: 1 };
    step.previewSize = 96;
    const wire = structuredClone({ ...step, options: serializeOptions(step.options) });
    const video = { ...frame, hasVideoInput: true };
    const direct = planChain({ ...video, chain: [step] });
    const sent = planChain({ ...video, chain: [wire] });
    expect(sent, name).not.toBeNull();
    // Some passes build uniforms from the current source. Compare the
    // resulting tables, not the identities of closures holding user options.
    for (const plan of [sent, direct]) {
      for (const pass of plan?.stages.flatMap((s) => s.passes) ?? []) {
        if (!pass.inputArgs) continue;
        const args = pass.inputArgs(frame.imageData, frame.width, frame.height, pass.args);
        expect(args, name).not.toBeNull();
        pass.args = args!;
        delete pass.inputArgs;
      }
    }
    expect(sent, name).toEqual(direct);
    const stage = sent!.stages.at(-1)!;
    expect(stage.preview, name).toEqual({ width: 96, height: 54 });
    const history = getFilterHistory(filterIndex[name], step.options);
    expect(!!stage.history, name).toBe(!!(history.prevOutput || history.prevInput));
    expect(!!stage.history?.needsInput, name).toBe(!!history.prevInput);
    // Uniforms are uploaded as float32 and all working buffers are word aligned.
    expect(stage.passes.length, name).toBeGreaterThan(0);
    for (const pass of stage.passes) {
      expect(
        pass.args.every((n) => Number.isFinite(Math.fround(n))),
        name,
      ).toBe(true);
      expect((pass.scratch ?? 0) % 4, name).toBe(0);
      expect(pass.count ?? frame.width * frame.height, name).toBeGreaterThan(0);
    }
  }
});

it.each(["Triangle dither", "Random"])("%s reproduces a frame's noise after scrubbing", (name) => {
  const frame = request(entry(name));
  const noise = (frameIndex: number) => planChain({ ...frame, frameIndex })?.stages;
  const initial = noise(0);
  expect(initial).toBeDefined();
  expect(noise(108000)).not.toEqual(initial);
  expect(noise(0)).toEqual(initial);
  if (name === "Triangle dither") {
    frame.chain = [entry(name, { animateNoise: false, seed: 993 })];
    expect(noise(108000)).toEqual(noise(0));
    expect(noise(0)).not.toEqual(initial);
  }
});

it("retains the selected custom ink colors on the way to the dither worker", () => {
  const colors = [
    [19, 33, 87, 255],
    [229, 199, 104, 255],
  ];
  const palette = { ...user, options: { ...user.defaults, colors } };
  for (const name of ["Triangle dither", "Random", "Threshold Map", "Dither Gradient"]) {
    const step = entry(name, { palette });
    const wire = structuredClone({ ...step, options: serializeOptions(step.options) });
    const planned = planChain(request(wire));
    expect(planned, name).not.toBeNull();
    expect(planned, name).toEqual(planChain(request(step)));
    expect(planned, name).not.toEqual(planChain(request(entry(name))));
  }
});

it.each([false, true])(
  "allows Riemersma on WebGPU independently of WASM (%s)",
  (wasmAcceleration) => {
    const scan = { ...request(entry("Riemersma")), wasmAcceleration };
    expect(planChain(scan)).toBeNull();
    expect(planChain({ ...scan, hasVideoInput: true })).not.toBeNull();
    expect(
      planChain({ ...scan, chain: [entry("Riemersma", { errorStrength: 0 })] }),
    ).not.toBeNull();
  },
);

it("preserves serpentine dependencies unless the settings remove them", () => {
  for (const name of diffusionKernels.keys()) {
    expect(planChain(request(entry(name))), name).toBeNull();
    expect(planChain(request(entry(name, { serpentine: false }))), name).not.toBeNull();
    for (const settings of [
      { temporalBleed: 0.2 },
      { temporalMode: "HOLD" },
      { temporalMode: "VOTE" },
      { scanOrder: "HILBERT" },
    ])
      expect(planChain(request(entry(name, { serpentine: false, ...settings }))), name).toBeNull();
  }
});

it("can measure a stamped CRT Degauss burst without making idle frames into GPU jobs", () => {
  const draw = (stamp?: number, triggerMode = "MANUAL") => {
    const step = entry("CRT Degauss", { _crtBurstFrame: stamp, duration: 12, triggerMode });
    return planChain({ ...request(step), frameIndex: 14 });
  };
  expect(draw()).toBeNull();
  expect(draw(15)).toBeNull();
  expect(draw(2)).toBeNull();
  expect(draw(3, "SCENE_CUT")).toBeNull();
  expect(draw(3)?.stages[0].history).toBeUndefined();
  expect(draw(3)).not.toBeNull();
});

it("plans the camera at sensor size while keeping the requested canvas and preview sizes", () => {
  const shot = entry("Mavica FD7");
  const req = { ...request({ ...shot, previewSize: 96 }), width: 1280, height: 720 };
  const plan = planChain(req);
  expect(plan?.width).toBe(1280);
  expect(plan?.height).toBe(720);
  expect(plan?.stages[0].preview).toEqual({ width: 96, height: 54 });
  expect(planChain({ ...req, chain: [entry("Mavica FD7", { nativeVgaOutput: true })] })).toBeNull();
  expect(planChain(request(shot, entry("Vignette")))).toBeNull();
});

it("plans the standard luma motion search only when it can keep the exact vector grid", () => {
  const draw = (options = {}) => ({
    ...request(entry("Motion Vectors", options)),
    hasVideoInput: true,
  });
  const overlay = planChain(draw())!.stages[0];
  expect(overlay.history?.needsInput).toBe(true);
  expect(overlay.history?.inputOnly).toBe(true);
  expect(planChain(draw({ display: "TRAILS" }))?.stages[0].history?.inputOnly).toBe(false);
  for (const options of [
    { cellSize: 16 },
    { searchRadius: 5 },
    { sourceMode: "RGB" },
    { display: "HSL_SPLIT_ARROWS" },
  ])
    expect(planChain(draw(options))).toBeNull();
  expect(planChain({ ...draw(), isAnimating: false })).toBeNull();
  expect(planChain({ ...draw(), chain: [entry("Motion Vectors"), entry("Vignette")] })).toBeNull();
});

it("can delay the original frame on either branch without guessing an intermediate", () => {
  const first = entry("Delay", { frames: 2 });
  const second = {
    ...entry("Delay", { frames: 4 }),
    id: "later",
    branch: { id: "later", from: "source" as const },
  };
  expect(planChain(request(first, second))).not.toBeNull();
  expect(planChain(request(entry("Grayscale"), second))).not.toBeNull();
  expect(planChain(request(entry("Grayscale"), first))).toBeNull();
  expect(planChain({ ...request(first), isAnimating: false })).toBeNull();
  expect(
    planChain({ ...request(entry("Delay", { frames: 60 })), width: 1920, height: 1080 }),
  ).toBeNull();
});

it("keeps a requested color preview separate from the full precision result", () => {
  const frame = request(
    entry("Brightness/Contrast", { highPrecision: true }),
    entry("Curves"),
    entry("Levels"),
    entry("Sepia"),
  );
  const plain = planChain(frame)!.stages;
  expect(plain.map((s) => s.index)).toEqual([3]);
  frame.chain[1].previewSize = 200;
  const marked = planChain(frame)!.stages;
  expect(marked.map((s) => s.index)).toEqual([1, 3]);
  expect(marked[0].preview).toEqual({ width: 200, height: 112 });
  expect(marked[1].prefix).toBe(true);
  expect(marked[1].passes).toEqual(plain[0].passes);
  const full = planChain({ ...frame, stepOutputs: true })!.stages;
  expect(full.map((s) => s.index)).toEqual([0, 1, 2, 3]);
  expect(full.every((s) => !s.preview)).toBe(true);
  expect(full[1].passes).toEqual(marked[0].passes);
  expect(full[3].passes).toEqual(plain[0].passes);
});

it("preserves the split point and applies the filter mask before each branch blend", () => {
  const frame = request(entry("Levels"), entry("Grayscale"), entry("Invert"), entry("Sepia"));
  const mask = { by: "light" as const, at: 0.2, soft: 0.1 };
  frame.chain[3].mix = { strength: 0.3, mask };
  for (const blend of BRANCH_BLENDS) {
    const branch = { id: "side", back: 1, blend, mix: { strength: 0.7, linearLight: true } };
    frame.chain[2].branch = frame.chain[3].branch = branch;
    const { stages } = planChain(frame)!;
    expect(stages[1].save, blend).toBe(true);
    expect(stages[2].from, blend).toBe(1);
    expect(
      stages[2].passes.some((p) => p.over),
      blend,
    ).toBe(false);
    expect(
      stages[3].passes.flatMap((p) => p.over ?? []),
      blend,
    ).toEqual(["input", "branch"]);
  }
  frame.chain[2].branch = frame.chain[3].branch = { id: "side", from: "source" };
  expect(planChain(frame)!.stages[2].from).toBe(0);
  // A cached partial chain that needs the separate full source must fall back.
  expect(planChain({ ...frame, sourceData: frame.imageData })).toBeNull();
});

it.each([
  "Ordered",
  "Quantize",
  "Pixelate",
  "Halftone",
  "Anime Tone Bands",
  "Gaussian Blur",
  "Gradient Map",
  "Mirror",
  "Emboss",
])("%s keeps custom palettes intact or declines the whole step", (name) => {
  const colors = Array.from({ length: 256 }, (_, i) => [i, 255 - i, i ^ 127, 255]);
  const plan = (inks: number[][], colorDistanceAlgorithm = "RGB") => {
    const palette = { ...user, options: { colors: inks, colorDistanceAlgorithm } };
    return planChain(
      request({
        ...entry(name),
        options: serializeOptions({ ...filterIndex[name].defaults, palette }),
      }),
    );
  };
  for (const space of ["RGB", "RGB_APPROX", "LAB", "HSV", "OKLAB"]) {
    const small = colors.slice(0, 3);
    const pass = plan(small, space);
    expect(pass, space).not.toBeNull();
    // The palette is ordered. Swapping two inks can break an equidistant tie.
    const reversed = plan(small.reverse(), space);
    expect(reversed, space).not.toBeNull();
    expect(pass, space).not.toEqual(reversed);
  }
  expect(plan(colors)).not.toBeNull();
  expect(plan([...colors, [1, 2, 3, 255]])).toBeNull();
  expect(
    plan([
      [0, 0, 0],
      [0, 256, 1],
    ]),
  ).toBeNull();
  expect(
    plan([
      [20, 30, 40],
      [10, 20.5, 30],
    ]),
  ).toBeNull();
});

it.each(["MAX", "ADDITIVE"])("avoids a rounded input at a %s exposure threshold", (mode) => {
  const trail = entry("Long Exposure", { mode });
  const frame = request(entry("Grayscale"), trail);
  expect(planChain(frame)).not.toBeNull();
  expect(planChain({ ...frame, linearize: true })).toBeNull();
  expect(planChain(request(entry("Vignette"), trail))).toBeNull();
  expect(
    planChain(request(entry("Vignette"), entry("Long Exposure", { mode: "BLEND" }))),
  ).not.toBeNull();
  expect(planChain(request({ ...entry("Invert"), mix: { strength: 0.7 } }, trail))).toBeNull();
});

it("keeps history by entry and drops stale frame sizes after a resolution change", () => {
  const edge = entry("Temporal Edge");
  const frame = request({ ...edge, id: "left" }, { ...edge, id: "right" });
  const input = frame.imageData.slice(0);
  const output = frame.imageData.slice(0);
  frame.prevInputs = { left: input, right: new ArrayBuffer(4) };
  frame.prevOutputs = { left: new ArrayBuffer(4), right: output };
  const [left, right] = planChain(frame)!.stages;
  expect(left.history?.input).toBe(input);
  expect(left.history?.output).toBeUndefined();
  expect(right.history?.input).toBeUndefined();
  expect(right.history?.output).toBe(output);
});

it("preserves the exact light entering Stable Dither and can time the search separately", () => {
  const light = entry("Relight");
  const dots = entry("Stable Dither");
  const line = [light, dots];
  expect(planChain(request(light))).toBeTruthy();
  expect(planChain(request(...line))).toBeNull();
  expect(mixedSpans(line, false)).toEqual([{ from: 1, end: 2 }]);
  expect(mixedSpans(line, false, () => false)).toEqual([]);
  expect(mixedSpans([{ ...light, mix: { strength: 0.5 } }, dots], false)).toEqual([]);
  expect(mixedSpans([light, dots, entry("Invert")], false)).toEqual([]);
});

it("keeps sampled clouds on the reference path before a region selection", () => {
  const sky = entry("Anime Sky");
  const chain = [sky, entry("Foliage Simplifier"), entry("Kuwahara"), entry("Anime Color Grade")];
  expect(planChain(request(...chain.slice(0, 2)))).not.toBeNull();
  expect(planChain(request(...chain))).toBeNull();
  expect(mixedSpans(chain, false)).toEqual([{ from: 1, end: 4 }]);
});

it.each(["Anime Color Grade", "Color balance"])(
  "keeps %s rounding out of the ink threshold",
  (grade) => {
    const chain = [entry(grade), entry("Anime Ink Lines")];
    expect(planChain(request(chain[0]))).toBeTruthy();
    expect(planChain(request(...chain))).toBeNull();
    expect(mixedSpans(chain, false)).toEqual([{ from: 1, end: 2 }]);
  },
);

it("permits parallel error feedback only during video, without crossing another ink or feedback step", () => {
  for (const name of [...diffusionKernels.keys(), "Riemersma"]) {
    const frame = { ...request(entry(name)), hasVideoInput: true };
    expect(planChain(frame), name).not.toBeNull();
    expect(planChain({ ...frame, isAnimating: false }), name).toBeNull();
    expect(planChain({ ...frame, chain: [...frame.chain, entry("Ordered")] }), name).toBeNull();
    expect(
      planChain({ ...frame, chain: [entry("Long Exposure"), ...frame.chain] }),
      name,
    ).toBeNull();
  }
  const requestFor = (options: Record<string, unknown>) => ({
    ...request(entry("Atkinson", options)),
    hasVideoInput: true,
  });
  for (const rowAlternation of ["TRIANGULAR", "BITREVERSE", "GRAYCODE", "PRIME", "RANDOM"]) {
    expect(
      planChain(requestFor({ scanOrder: "VERTICAL", rowAlternation })),
      rowAlternation,
    ).not.toBeNull();
  }
  expect(planChain(requestFor({ rowAlternation: "UNKNOWN" }))).toBeNull();
  const palette = {
    ...user,
    options: {
      ...user.options,
      colors: [
        [255, 0, 0, 255],
        [0, 255, 0, 255],
      ],
      colorDistanceAlgorithm: "OKLAB",
    },
  };
  expect(planChain(requestFor({ palette }))).not.toBeNull();
  expect(
    planChain({ ...request(entry("Floyd-Steinberg", { palette })), hasVideoInput: true }),
  ).toBeNull();
  expect(
    planChain(
      requestFor({
        palette: {
          ...palette,
          options: {
            ...palette.options,
            colors: [
              [255, 0, 0, 0],
              [0, 255, 0, 255],
            ],
          },
        },
      }),
    ),
  ).toBeNull();
  for (const options of [
    { temporalMode: "VOTE" },
    { temporalBleed: 0.5 },
    { scanOrder: "RANDOM_PIXEL" },
    { perceptual: true },
  ]) {
    expect(planChain(requestFor(options))).toBeNull();
  }
});

it("keeps palette diffusion on video only, with complete opaque inks and supported metrics", () => {
  const name = "Floyd-Steinberg";
  const plan = (colors: number[][], distance: string, video = true) => {
    const palette = {
      ...user,
      options: { ...user.options, colors, colorDistanceAlgorithm: distance },
    };
    return planChain({ ...request(entry(name, { palette })), hasVideoInput: video });
  };
  for (const colors of [THEMES.WPLACE_SIMPLE, THEMES.WPLACE_COMPLETE]) {
    for (const distance of ["RGB", "RGB_APPROX"]) {
      expect(plan(colors, distance)).not.toBeNull();
      expect(plan(colors, distance, false)).toBeNull();
    }
    expect(plan(colors, "HSV")).toBeNull();
    expect(plan([...colors, [255, 255, 255, 0]], "RGB")).toBeNull();
  }
});

it("preserves JPEG block history and legacy quality without enabling unsupported palettes", () => {
  const name = "JPEG Artifact";
  const input = request(entry(name, { temporalHold: 1 }));
  const history = input.imageData.slice(0);
  input.prevOutputs[name] = history;
  const rendered = planChain(input);
  expect(rendered?.stages[0].history?.output).toBe(history);
  expect(
    planChain({ ...input, prevOutputs: { [name]: new ArrayBuffer(4) } })?.stages[0].history?.output,
  ).toBeUndefined();
  const legacy = entry(name, { quality: 45 });
  delete legacy.options?.qualityLuma;
  delete legacy.options?.qualityChroma;
  expect(planChain(request(legacy))).toEqual(
    planChain(request(entry(name, { qualityLuma: 45, qualityChroma: 45 }))),
  );
  expect(
    planChain(request(entry(name, { palette: { name: "nearest", options: { levels: 3 } } }))),
  ).toBeNull();
});

it("bounds Pixelsort by the length of each sortable line and keeps unsupported spans on the original path", () => {
  const line = (options: Record<string, unknown>, width = 2048) =>
    planChain({ ...request(entry("Pixelsort", options)), width });
  expect(line({ direction: "ROW", maxIntervalSize: 3 })).toBeTruthy();
  expect(line({ direction: "ROW" }, 2049)).toBeNull();
  expect(line({ direction: "COLUMN", comparator: "RGBA" }, 2049)).toBeTruthy();
  for (const option of [
    { direction: "SPIRAL" },
    { comparator: "LABA" },
    { linearLuminance: true },
    { extraIntervalStartChance: 0.2 },
    { sortPixelLuminanceChangeAbove: 0 },
    { sortPixelLuminanceAbove: 10.001 },
    { palette: { name: "nearest", options: { levels: 3 } } },
  ])
    expect(line(option)).toBeNull();
});

it("only plans Glitch when the raw BMP damage is reproducible", () => {
  const bmp = (options: Record<string, unknown>) =>
    planChain(request(entry("Glitch", { format: "IMAGE_BMP", ...options })));
  expect(bmp({ hold: true })).toBeTruthy();
  expect(bmp({ newDamage: "frame" })).toBeTruthy();
  expect(bmp({ newDamage: "rate" })).toBeNull();
  expect(bmp({ newDamage: "cumulative", errors: 12 })).toBeNull();
  const cumulative = (patterns: number, playbackTime = 4) =>
    planChain({
      ...request(
        entry("Glitch", {
          format: "IMAGE_BMP",
          newDamage: "cumulative",
          rate: 4,
          errors: 12,
          patterns,
        }),
      ),
      playbackTime,
    });
  expect(cumulative(4)).toBeTruthy();
  expect(cumulative(6)).toBeNull();
  // An oversized window is already ineligible while it is filling. The
  // measured renderer decision is shared by all times, including after a seek.
  expect(cumulative(6, 0)).toBeNull();
  expect(bmp({ format: "IMAGE_JPEG" })).toBeNull();
  expect(bmp({ errors: Infinity })).toBeNull();
});

it("keeps unsupported glyphs and malformed Blend settings on the original renderer", () => {
  for (const options of [
    { characterFlip: 0.1 },
    { characterSizeVariation: 0.2 },
    { classicGreen: true, greenPhosphorGlow: true },
  ])
    expect(planChain(request(entry("ASCII", options)))).toBeNull();
  expect(planChain(request(entry("Blend", { color: [0, 12] })))).toBeNull();
  expect(planChain(request(entry("Blend", { mode: "UNKNOWN" })))).toBeNull();
});

it("uses the prior Oscilloscope display at the same size and drops stale history", () => {
  const name = "Oscilloscope";
  const source = request(entry("Invert"), entry(name, { display: "PARADE" }));
  const output = source.imageData.slice(0);
  source.prevOutputs[name] = output;
  expect(planChain(source)?.stages[1].history?.output).toBe(output);
  source.prevOutputs[name] = new ArrayBuffer(4);
  expect(planChain(source)?.stages[1].history?.output).toBeUndefined();
  const off = request(entry(name, { display: "TRACE", persistence: 0, bloom: 0 }));
  off.prevOutputs[name] = output;
  expect(planChain(off)?.stages[0].history?.output).toBeUndefined();
  expect(planChain({ ...source, inputBitmap: {} as ImageBitmap })).toBeNull();
  for (const options of [
    { display: "UNKNOWN" },
    { phosphor: "UNKNOWN" },
    { beamWidth: NaN },
    { bloom: 5000 },
    { palette: { name: "nearest", options: { levels: 8 } } },
  ])
    expect(planChain(request(entry(name, options)))).toBeNull();
});

it("keeps the beam stable around grades and discrete ink choices", () => {
  const scope = entry("Oscilloscope");
  expect(planChain(request(entry("Flip"), scope, entry("Bloom")))).toBeTruthy();
  expect(planChain(request(entry("Gaussian Blur"), scope))).toBeNull();
  expect(planChain(request(scope, entry("Binarize")))).toBeNull();
});

it("only prepares a Flip-Dot grid with the original source bytes", () => {
  const dots = entry("Flip-Dot Display");
  expect(planChain(request(dots, entry("Invert")))).toBeTruthy();
  expect(planChain(request(entry("Invert"), dots))).toBeNull();
  expect(planChain({ ...request(dots), inputBitmap: {} as ImageBitmap })).toBeNull();
});

it("bounds Pixel Art Upscale by output pixels and measures previews at twice the input size", () => {
  const upscale = { ...entry("Pixel Art Upscale"), previewSize: 256 };
  const input = { ...request(upscale), width: 97, height: 41 };
  const plan = planChain(input);
  expect(plan?.stages[0].preview).toEqual({ width: 194, height: 82 });
  expect(planChain({ ...input, inputBitmap: {} as ImageBitmap })).toBeNull();
  expect(planChain({ ...input, width: 3840, height: 2160 })).toBeNull();
  expect(planChain(request(upscale, entry("Invert")))).toBeNull();
  expect(planChain(request({ ...upscale, resolution: 0.5 }))).toBeNull();
  expect(planChain(request(entry("Pixel Art Upscale", { pixelSize: 0 })))).toBeNull();
  expect(planChain(request(entry("Pixel Art Upscale", { algorithm: "UNSUPPORTED" })))).toBeNull();
});
