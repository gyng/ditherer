// @vitest-environment node
import { expect, it } from "vitest";
import { filterIndex } from "../../packages/ditherer-filters/src/filters";
import { fixedEffects } from "../../packages/ditherer-filters/src/gpu/fixedEffects";
import { emitShade } from "../../packages/ditherer-filters/src/gpu/emitShade";
import { planChain } from "../../packages/ditherer-filters/src/gpu/chain";
import { bindVideo } from "../../packages/ditherer-filters/src/gpu/video";
import { compatibleOutput } from "../../packages/ditherer-filters/src/gpu/precision";
import type {
  WorkerChainEntry,
  WorkerFilterRequest,
} from "../../packages/ditherer-filters/src/workers/types";

const entry = (name: string): WorkerChainEntry => ({
  id: name,
  filterName: name,
  displayName: name,
  options: filterIndex[name].defaults ?? {},
});
const request = (...chain: WorkerChainEntry[]): WorkerFilterRequest => ({
  width: 13,
  height: 7,
  imageData: new ArrayBuffer(13 * 7 * 4),
  chain,
  frameIndex: 4,
  degaussFrame: -2147483648,
  hasVideoInput: true,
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
});

it("uses one immutable shader as options change and ignores serialized code", () => {
  const defaults = filterIndex["Anime Sparkles"].defaults!;
  const run = (changes = {}, frame = 5) =>
    fixedEffects["Anime Sparkles"]({ ...defaults, ...changes }, 333, 211, frame)?.[0];
  const initial = run()!;
  expect(initial).toBeDefined();
  const other = run({ tint: [20, 40, 100], threshold: 0.12 }, 13)!;
  expect(other.args).not.toEqual(initial.args);
  expect(initial.extra).toBeTruthy();
  expect(other.extra).toEqual(initial.extra);
  expect(run({ shader: "discard;", tint: [], size: null })).toEqual(initial);
  expect(run({ speed: 0 }, 12)).toEqual(run({ speed: 0 }, 1));
  expect(run({}, 12)?.args).not.toEqual(run({}, 1)?.args);
});

it("excludes editable sources from fixed effects", () => {
  for (const name of ["Custom shader", "Program"]) expect(fixedEffects).not.toHaveProperty(name);
});

it("uses the original source for adaptive HAM registers and rejects later stages", () => {
  const ham = entry("Amiga HAM6"),
    invert = entry("Invert");
  expect(planChain(request(ham, invert))).not.toBeNull();
  expect(planChain(request(invert, ham))).toBeNull();
  expect(planChain({ ...request(ham), inputBitmap: {} as ImageBitmap })).toBeNull();
});

it("declines picture options that would disagree with the Canvas mask or border", () => {
  const inset = entry("Picture in Picture");
  for (const bad of [{ x: null }, { angle: NaN }, { color: [0, 45, 309] }]) {
    expect(planChain(request({ ...inset, options: { ...inset.options, ...bad } }))).toBeNull();
  }
});

it("keeps a transparent inset inside its branch until it joins the opaque main picture", () => {
  const main = entry("Invert"),
    next = entry("Grayscale"),
    inset = entry("Picture in Picture");
  expect(planChain(request(main, inset, next))).not.toBeNull();
  expect(planChain({ ...request(inset), inputBitmap: {} as ImageBitmap })).toBeNull();
  const bare = { ...inset, options: { ...inset.options, behind: false } };
  expect(planChain(request(bare))).toBeNull();
  expect(planChain(request(main, bare, next))).toBeNull();
  const branch = { id: "inset", from: "source" as const };
  const overlay = { ...bare, branch };
  expect(planChain(request(main, overlay, next))).not.toBeNull();
  expect(planChain(request(main, overlay, { ...next, branch }))).toBeNull();
  expect(planChain(request(main, { ...overlay, mix: { strength: 0.4 } }))).toBeNull();
});

it("composes call panes only from a matching previous output for this entry", () => {
  const windows = entry("Infinite Call Windows");
  const req = request(windows);
  const feedback = () => planChain(req)?.stages[0].history;
  req.prevInputs[windows.id] = req.imageData.slice(0);
  req.prevOutputs.other = req.imageData.slice(0);
  expect(feedback()).toMatchObject({ id: windows.id, needsInput: false, output: undefined });
  req.prevOutputs[windows.id] = new ArrayBuffer(16);
  expect(feedback()?.output).toBeUndefined();
  const previous = req.imageData.slice(0);
  req.prevOutputs[windows.id] = previous;
  expect(feedback()?.output).toBe(previous);
  const oversized = { ...windows, options: { ...windows.options, depth: 1000000 } };
  expect(planChain({ ...req, chain: [oversized] })).toBeNull();
});

it("searches for motion in Rolling Shutter only when it has the last frame and reads it", () => {
  const first = entry("Rolling Shutter");
  const req = request(first);
  const searches = () => planChain(req)?.stages[0].passes.some((pass) => pass.group);
  expect(searches()).toBe(false);
  req.prevInputs[first.id] = new ArrayBuffer(16);
  expect(searches()).toBe(false);
  req.prevInputs[first.id] = req.imageData.slice(0);
  expect(searches()).toBe(true);
  first.options = { ...first.options, readout: 0 };
  expect(searches()).toBe(false);
});

it("keeps transparent PXL-2000 history from feeding an opaque-only pass", () => {
  const first = entry("PXL-2000");
  const req = request(first, entry("Motion Pixelate"));
  new Uint8Array(req.imageData).fill(255);
  req.frameIndex = 1;
  const history = req.prevOutputs;
  const bind = (trial = false) => bindVideo(req, planChain(req)!.stages, trial);
  history[first.id] = req.imageData.slice(0);
  expect(bind()).not.toBeNull();
  new Uint8Array(history[first.id])[7] = 254;
  expect(bind()).toBeNull();
  expect(bind(true)).toBeNull();
  // Ignore stale data and inactive history. Neither can affect this frame.
  const translucent = history[first.id];
  history[first.id] = new ArrayBuffer(16);
  expect(bind()).not.toBeNull();
  history[first.id] = translucent;
  req.frameIndex = 2;
  expect(bind()).not.toBeNull();
  first.options = { ...first.options, animSpeed: 60 };
  expect(bind()).toBeNull();
  req.frameIndex = 4;
  expect(bind()).not.toBeNull();
});

it("rejects stale slow-scan history after a seek and refreshes cassette stills", () => {
  const draw = (name: string, frameIndex: number, isAnimating: boolean, length = 13 * 7 * 4) => {
    const prev = new ArrayBuffer(length);
    const req = {
      ...request(entry(name)),
      frameIndex,
      isAnimating,
      prevInputs: { [name]: prev },
      prevOutputs: { [name]: prev },
    };
    const history = planChain(req)?.stages[0].history;
    expect(history).toBeDefined();
    expect(history?.input).toBeUndefined();
    return history?.output;
  };
  expect(draw("Apollo Slow-Scan TV", 0, true)).toBeUndefined();
  expect(draw("Apollo Slow-Scan TV", 1, true)).toBeDefined();
  expect(draw("PXL-2000", 1, false)).toBeUndefined();
  expect(draw("PXL-2000", 1, true)).toBeDefined();
  expect(draw("PXL-2000", 1, true, 16)).toBeUndefined();
});

it("only accumulates completed diorama samples and resets after a seek, resize or scene change", () => {
  const filter = { ...entry("Path-Traced Diorama"), place: 9 };
  const req = request(filter);
  req.prevOutputs[filter.id] = req.imageData.slice(0);
  const next = () => planChain(req)!.stages[0];
  const sample = () => next().passes[0].args;
  const initial = sample();
  bindVideo(req, [next()], true)!([]);
  expect(sample()).toEqual(initial);
  const complete = bindVideo(req, [next()], false)!;
  expect(sample()).toEqual(initial);
  complete([]);
  expect(sample()).not.toEqual(initial);
  for (let i = 0; i < 6; i++) bindVideo(req, [next()], false)!([]);
  const capped = sample();
  bindVideo(req, [next()], false)!([]);
  expect(sample()).toEqual(capped);
  req.hasVideoInput = false;
  expect(sample()).not.toEqual(capped);
  const restart = () => {
    bindVideo(req, [next()], false)!([]);
    req.hasVideoInput = true;
    req.frameIndex = 4;
    req.prevOutputs[filter.id] = req.imageData.slice(0);
    return sample();
  };
  req.frameIndex = 0;
  const reset = restart();
  expect(reset).not.toEqual(capped);
  bindVideo(req, [next()], false)!([]);
  req.prevOutputs[filter.id] = new ArrayBuffer(4);
  expect(restart()).toEqual(reset);
  bindVideo(req, [next()], false)!([]);
  const before = filter.options;
  filter.options = { ...before, focus: 1.25 };
  restart();
  filter.options = before;
  expect(sample()).toEqual(initial);
});

it("permits keying only at the end of an opaque byte chain and requires exact alpha", () => {
  const key = entry("Chroma key"),
    blur = entry("Gaussian Blur");
  expect(planChain(request(blur, key))).not.toBeNull();
  expect(planChain(request(key, blur))).toBeNull();
  expect(planChain(request({ ...key, mix: { strength: 0.75 } }))).toBeNull();
  expect(planChain({ ...request(key), inputBitmap: {} as ImageBitmap })).toBeNull();
  expect(
    compatibleOutput(
      [key],
      1,
      1,
      Uint8Array.of(0, 0, 0, 100).buffer,
      Uint8Array.of(0, 0, 0, 101).buffer,
    ),
  ).toBe(false);
});

it("uses the supplied beat and flash-limited period even when the video frame changes", () => {
  const pulse = (frame: number, settings = {}) =>
    fixedEffects.Strobe({ ...filterIndex.Strobe.defaults, ...settings }, 13, 7, frame)?.[0];
  const clock = { _beats: 3.25, period: 4 };
  expect(pulse(1, clock)).toBeDefined();
  expect(pulse(19, clock)).toEqual(pulse(1, clock));
  expect(pulse(1, { ...clock, period: 8 })).not.toEqual(pulse(1, clock));
  expect(pulse(1, { ...clock, _beats: 4 })).not.toEqual(pulse(1, clock));
  expect(pulse(1)).not.toEqual(pulse(20));
});

it("declines unsupported statements and bindings before scheduling a GPU draw", () => {
  for (const statement of [
    "discard;",
    "while (true) {}",
    "myUniform = 1.0;",
    "return undeclared();",
    "for (int i=0;i<u_count;i++) {}",
    "for(int i=0;i<32;i+=0){}",
    "for(int i=0;i<8192;i++){}",
    "return texture(u_sampler,p).rgb;",
  ]) {
    expect(
      emitShade("vec3 shade(vec2 p) {" + statement + " return vec3(1);}", new Map()),
    ).toBeNull();
  }
});

it("keeps the same colors and option fallback for a malformed saved filter", () => {
  const run = (changes = {}) =>
    fixedEffects.Fire({ ...filterIndex.Fire.defaults, ...changes }, 320, 180, 1)?.[0].args;
  const valid = run()!;
  expect(valid).toBeDefined();
  expect(run({ from: "UNKNOWN", color: [], height: null })).toEqual(valid);
  expect(run({ from: "EDGES" })).not.toEqual(valid);
  expect(run({ color: [20, 40, 100] })).not.toEqual(valid);
  expect(run({ height: Number.MAX_VALUE })).toBeUndefined();
});

it("budgets depth textures only when the shader uses the inferred surface", () => {
  const projected = (surface: string) =>
    fixedEffects["Normal Map"]({ ...filterIndex["Normal Map"].defaults, surface }, 80, 37, 1);
  const estimate = projected("SHAPE")?.[0].render?.bytes;
  const brightness = projected("BRIGHTNESS")?.[0].render?.bytes;
  expect(estimate).toBeGreaterThan(brightness!);
  expect(projected("UNKNOWN")).toBeNull();
});

it("uses downsampled flow and a full-size painted texture only where required", () => {
  const bytes = (name: string) =>
    fixedEffects[name](filterIndex[name].defaults!, 80, 37, 0)?.[0].render?.bytes;
  const sourceAndResult = 80 * 37 * 8;
  const flow = Math.ceil(80 / 3) * Math.ceil(37 / 3) * 4;
  const painted = 80 * 37 * 4;
  expect(bytes("Pencil Sketch")).toBe(sourceAndResult + flow);
  expect(bytes("Watercolor")).toBe(sourceAndResult + painted);
  expect(bytes("Brush Strokes")).toBe(sourceAndResult + flow + painted);
  // Bokeh uses two RGBA16F fields. The radiograph retains its original
  // transmission and both R16F scatter targets.
  expect(bytes("Bokeh")).toBe(sourceAndResult + 80 * 37 * 16);
  expect(bytes("X-Ray")).toBe(sourceAndResult + 80 * 37 * 6);
});

it("rebuilds the teletext character grid when a legacy column count changes", () => {
  const grid = (columns: number) =>
    fixedEffects.Teletext({ ...filterIndex.Teletext.defaults, columns }, 320, 240, 0)?.[0].render
      ?.bytes;
  const images = 320 * 240 * 8;
  expect(grid(40)).toBe(images + 2 * 40 * 24 * 4);
  expect(grid(20)).toBe(images + 2 * 20 * 19 * 4);
  expect(grid(40)).toBe(images + 2 * 40 * 24 * 4);
});

it("does not let malformed uniforms change the shader layout for later frames", () => {
  const run = (settings = {}) =>
    fixedEffects["Black Hole Lens"](
      { ...filterIndex["Black Hole Lens"].defaults, ...settings },
      128,
      63,
      4,
    );
  expect(run({ mass: [1, 2, 3] })).toBeNull();
  expect(run({ discTint: null })).toBeNull();
  const initial = run()?.[0];
  const tinted = run({ discTint: [110, 200, 15] })?.[0];
  expect(initial?.render).toBeDefined();
  expect(tinted?.render).toBe(initial?.render);
  expect(tinted?.args).not.toEqual(initial?.args);
  expect(tinted?.args).toHaveLength(initial!.args.length);
});

it("budgets the two quarter-size floating point textures only for image-shaped Liquid Glass", () => {
  const plan = (shape: string) =>
    fixedEffects["Liquid Glass"]({ ...filterIndex["Liquid Glass"].defaults, shape }, 83, 31, 1)?.[0]
      .render;
  const simple = plan("DOCK")!;
  expect(simple).toBeDefined();
  expect(plan("LENS")).toBe(simple);
  expect(plan("TILES")).toBe(simple);
  expect(plan("IMAGE")?.bytes).toBe(simple.bytes + 4 * Math.ceil(83 / 4) * Math.ceil(31 / 4));
  expect(plan("unknown")).toBeUndefined();
});

it("preserves unaligned byte offsets and normalizes invalid data-bend settings", () => {
  const run = (changes = {}) =>
    fixedEffects["Data Bend"]({ ...filterIndex["Data Bend"].defaults, ...changes }, 67, 53, 1)?.[0];
  const initial = run();
  expect(initial).toBeDefined();
  expect(run({ offset: 5 })?.args).not.toEqual(run({ offset: 4 })?.args);
  expect(run({ effect: "other" })).toEqual(initial);
  expect(run({ offset: 0 })).toEqual(run({ offset: 1 }));
});

it("keeps both source and painted history for either saved motion brush name", () => {
  for (const name of ["Motion Brush", "Optical Flow Trails"]) {
    const frame = request({
      ...entry(name),
      options: { ...filterIndex[name].defaults, mode: "brush" },
    });
    const source = frame.imageData.slice(0),
      paint = frame.imageData.slice(0);
    frame.prevInputs[name] = source;
    frame.prevOutputs[name] = paint;
    const first = planChain(frame)?.stages[0];
    expect(first?.history).toMatchObject({
      id: name,
      needsInput: true,
      input: source,
      output: paint,
    });
    frame.prevInputs[name] = new ArrayBuffer(4);
    expect(planChain(frame)?.stages[0].history?.input).toBeUndefined();
    expect(planChain({ ...frame, inputBitmap: {} as ImageBitmap })).toBeNull();
  }
});

it("requires source pixels before planning stained-glass panes", () => {
  const glass = entry("Stained Glass"),
    blur = entry("Gaussian Blur");
  expect(planChain(request(glass, blur))).not.toBeNull();
  expect(planChain(request(blur, glass))).toBeNull();
  expect(planChain({ ...request(glass), inputBitmap: {} as ImageBitmap })).toBeNull();
});

it("keeps a single reduced video filter at its own working size, with the preview taken after restoring", async () => {
  const { reducedWork } = await import("../../packages/ditherer-filters/src/gpu/reduced");
  for (const name of [
    "Cluster Quantize",
    "Palette Optimizer",
    "Floyd-Steinberg",
    "Riemersma",
    "N-Candidate",
    "Fax Machine",
  ]) {
    const step = { ...entry(name), resolution: 0.35, previewSize: 256 };
    const req = { ...request(step), width: 1281, height: 721 };
    const reduced = reducedWork(req);
    expect(reduced).toMatchObject({ width: 448, height: 252 });
    expect(reduced?.chain[0].previewSize).toBeUndefined();
    expect(reduced?.chain[0].resolution ?? 1).toBe(1);
    expect(planChain({ ...req, ...reduced })).not.toBeNull();
    expect(reducedWork({ ...req, chain: [step, entry("Bloom")] })).toBeNull();
    expect(reducedWork({ ...req, stepOutputs: true })).toBeNull();
    expect(reducedWork({ ...req, isAnimating: false })).toBeNull();
    expect(
      reducedWork({ ...req, chain: [{ ...step, area: { id: "brush", strokes: [] } }] }),
    ).toBeNull();
  }
});

it("never discards history or a mix to accelerate a reduced dither", async () => {
  const { reducedWork } = await import("../../packages/ditherer-filters/src/gpu/reduced");
  const step = { ...entry("Floyd-Steinberg"), resolution: 0.5 };
  const req = { ...request(step), width: 1024, height: 576 };
  expect(reducedWork(req)).not.toBeNull();
  expect(reducedWork({ ...req, chain: [{ ...step, mix: { strength: 0.5 } }] })).toBeNull();
  step.options = { ...step.options, temporalMode: "BLEED", temporalBleed: 0.4 };
  expect(reducedWork(req)).toBeNull();
  const optimizer = { ...entry("Palette Optimizer"), resolution: 0.5 };
  optimizer.options = { ...optimizer.options, mode: "image", stability: 0.1 };
  expect(reducedWork({ ...req, chain: [optimizer] })).toBeNull();
});
