// @vitest-environment node
import { expect, it } from "vitest";
import { filterIndex, getFilterHistory } from "../../packages/ditherer-filters/src/filters";
import { planChain } from "../../packages/ditherer-filters/src/gpu/chain";
import type { WorkerFilterRequest } from "../../packages/ditherer-filters/src/workers/types";

const crt = filterIndex.rgbStripe;
function frame(settings: Record<string, unknown>): WorkerFilterRequest {
  const options = { ...crt.defaults, ...settings };
  return {
    width: 640,
    height: 360,
    imageData: new ArrayBuffer(0),
    chain: [{ id: "tube", displayName: "CRT emulation", filterName: crt.name, options }],
    frameIndex: 100,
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

it("keeps previous output for field weaving and phosphor decay", () => {
  for (const settings of [
    { tubeProfile: "CUSTOM", interlace: true },
    { tubeProfile: "CONSUMER_525", interlace: false },
    { tubeProfile: "CONSUMER_625" },
    { tubeProfile: "BROADCAST" },
    { persistence: 0.2 },
  ]) {
    const req = frame(settings);
    expect(getFilterHistory(crt, req.chain[0].options).prevOutput).toBe(true);
    const previous = new Uint8Array(req.width * req.height * 4).fill(255);
    req.prevOutputs.tube = previous.buffer;
    expect(planChain(req)?.stages[0].history?.output).toBe(previous.buffer);
    // Never turn a history-bearing tube into a display-only bitmap.
    expect(planChain({ ...req, inputBitmap: {} as ImageBitmap })).toBeNull();
    previous[3] = 0;
    expect(planChain(req)).toBeNull();
  }
});

it("does not read back a progressive CRT just to retain an unused frame", () => {
  for (const settings of [{}, { tubeProfile: "APERTURE_GRILLE", interlace: true }]) {
    const req = frame(settings);
    expect(getFilterHistory(crt, req.chain[0].options).prevOutput).toBeFalsy();
    const plan = planChain(req);
    expect(plan).not.toBeNull();
    expect(plan?.stages[0].history).toBeUndefined();
  }
});

it("returns to the regular CRT raster after a 45-frame degauss", () => {
  const req = frame({});
  expect(planChain({ ...req, degaussFrame: 100 })).toBeNull();
  expect(planChain({ ...req, degaussFrame: 56 })).toBeNull();
  expect(planChain({ ...req, degaussFrame: 55 })).not.toBeNull();
});

it("keeps the original renderer for large custom warps and extra quantization", () => {
  const hd = { width: 1920, height: 1080 };
  expect(planChain({ ...frame({}), ...hd })).not.toBeNull();
  expect(planChain({ ...frame({ tubeProfile: "CUSTOM", curvature: 0.1 }), ...hd })).toBeNull();
  expect(planChain(frame({ palette: { name: "nearest", options: { levels: 2 } } }))).toBeNull();
  expect(planChain(frame({ blur: true }))).toBeNull();
});
