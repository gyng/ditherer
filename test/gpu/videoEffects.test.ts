// @vitest-environment node
import { expect, it } from "vitest";
import { updateAverage } from "../../packages/ditherer-filters/src/workers/average";
import { compatibleOutput } from "../../packages/ditherer-filters/src/gpu/precision";
import { planChain } from "../../packages/ditherer-filters/src/gpu/chain";
import type {
  WorkerChainEntry,
  WorkerFilterRequest,
} from "../../packages/ditherer-filters/src/workers/types";
import { heldSource } from "../../packages/ditherer-filters/src/filters/stopMotion";

it("keeps a Stop Motion pose only for its own entry on forward playback", () => {
  const next = (frame: number, entry = "a", trial = false) =>
    heldSource(1, 1, 3, frame, 71, trial, entry);
  const pose = Uint8ClampedArray.of(45, 65, 90, 255);
  next(5).commit(pose);
  expect(next(4).pixels).toBeUndefined();
  expect(next(6, "b", true).pixels).toBeUndefined();
  next(6, "b", true).commit(pose);
  expect(next(6).pixels).toEqual(pose);
  next(6).commit(pose);
  next(6).commit(pose);
  expect(next(7).pixels).toEqual(pose);
  next(7).commit(pose);
  expect(next(7).pixels).toEqual(pose);
  expect(next(8).pixels).toBeUndefined();
  next(8).commit(pose);
  expect(next(9, "b").pixels).toBeUndefined();
});

it("uses the same previous average for both renderers and resets on resize", () => {
  const old = Float32Array.of(10, 50, 80, 255);
  const input = Uint8ClampedArray.of(90, 200, 100, 255);
  const current = updateAverage(input, old.buffer, true);
  expect([...old]).toEqual([10, 50, 80, 255]);
  expect([...new Float32Array(current)]).toEqual([18, 65, 82, 255]);
  expect(new Float32Array(updateAverage(input, old.buffer))).toEqual(new Float32Array(current));
  const resized = Uint8ClampedArray.of(1, 2, 3, 4, 5, 6, 7, 8);
  expect([...new Float32Array(updateAverage(resized, current))]).toEqual([...resized]);
});

it("holds a copy until a real frame advances the counter, then resets on edits", () => {
  const slot = 76;
  const next = (frame: number, hold = 3, trial = false) =>
    heldSource(1, 1, hold, frame, slot, trial);
  const red = Uint8ClampedArray.of(255, 0, 0, 255);
  const green = Uint8ClampedArray.of(0, 255, 0, 255);
  next(0).commit(red);
  red.fill(0);
  next(1).commit(green);
  expect(next(1, 3, true).pixels?.[0]).toBe(255);
  expect(next(2).pixels?.[0]).toBe(255);
  next(2).commit(green);
  expect(next(3).pixels).toBeUndefined();
  next(3).commit(green);
  expect(next(3, 3, true).pixels?.[1]).toBe(255);
  expect(next(4, 4).pixels).toBeUndefined();
  expect(next(0).pixels).toBeUndefined();
});

it("ends a compute chain at an alpha cutout without disqualifying opaque scene modes", () => {
  const entry = (name: string, options: Record<string, unknown> = {}): WorkerChainEntry => ({
    filterName: name,
    id: name,
    displayName: name,
    options,
  });
  const plan = (...chain: WorkerChainEntry[]) => {
    const req: WorkerFilterRequest = {
      chain,
      width: 1,
      height: 1,
      imageData: Uint8Array.of(10, 20, 30, 255).buffer,
      prevInputs: {},
      prevOutputs: {},
      emaMaps: {},
      frameIndex: 1,
      degaussFrame: -2147483648,
      isAnimating: true,
      webglAcceleration: true,
      wasmAcceleration: true,
      linearize: false,
      convertGrayscale: false,
    };
    return planChain(req);
  };
  const cutout = entry("Scene Separation", { mode: "FOREGROUND", background: "TRANSPARENT" });
  expect(plan(cutout)).not.toBeNull();
  expect(plan(cutout, entry("Motion Pixelate"))).toBeNull();
  expect(
    plan(entry("Scene Separation", { mode: "BACKGROUND" }), entry("Motion Pixelate")),
  ).not.toBeNull();
});

it("tolerates an isolated wake interpolation tie while preserving transparency and threshold choices", () => {
  const wake = { id: "a", filterName: "Wake Turbulence", displayName: "Wake", options: {} };
  const ink = { id: "b", filterName: "Ordered", displayName: "Ink", options: {} };
  const source = new Uint8Array(64 * 32 * 4).fill(255);
  const out = source.slice();
  const matches = (chain: WorkerChainEntry[]) =>
    compatibleOutput(chain, 64, 32, out.buffer, source.buffer);
  out[0] = 253;
  expect(matches([wake])).toBe(true);
  expect(matches([wake, ink])).toBe(false);
  out[3] = 254;
  expect(matches([wake])).toBe(false);
  out[3] = 255;
  out[0] = 252;
  expect(matches([wake])).toBe(false);
  out[0] = 253;
  out[4] = 253;
  out[8] = 253;
  expect(matches([wake])).toBe(false);
});
