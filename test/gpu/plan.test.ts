// @vitest-environment node
import { expect, it } from "vitest";
import { filterIndex, getFilterHistory } from "../../packages/ditherer-filters/src/filters";
import { planChain } from "../../packages/ditherer-filters/src/gpu/chain";
import { supported } from "../../packages/ditherer-filters/src/gpu/registry";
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
    degaussFrame: -1,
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
  for (const name of supported) {
    // Texture suppression requires WebGL's subpixel trajectory.
    const step = entry(name, name === "Anime Ink Lines" ? { textureSuppression: 0 } : {});
    step.previewSize = 96;
    const wire = structuredClone({ ...step, options: serializeOptions(step.options) });
    const direct = planChain({ ...frame, chain: [step] });
    const sent = planChain({ ...frame, chain: [wire] });
    expect(sent, name).not.toBeNull();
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

it.each(["Ordered", "Quantize", "Pixelate", "Halftone"])(
  "%s keeps custom palettes intact or declines the whole step",
  (name) => {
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
  },
);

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
