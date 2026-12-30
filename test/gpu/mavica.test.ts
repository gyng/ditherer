// @vitest-environment node
import { expect, it } from "vitest";
import { defaults } from "../../packages/ditherer-filters/src/filters/mavicaFd7";
import { planChain } from "../../packages/ditherer-filters/src/gpu/chain";
import { mavicaPlan } from "../../packages/ditherer-filters/src/gpu/mavica";
import type { WorkerFilterRequest } from "../../packages/ditherer-filters/src/workers/types";

function request(width: number, height: number): WorkerFilterRequest {
  const name = "Mavica FD7";
  return {
    width,
    height,
    imageData: new ArrayBuffer(width * height * 4),
    chain: [{ id: "camera", displayName: name, filterName: name, options: defaults }],
    frameIndex: 7,
    isAnimating: true,
    stepOutputs: false,
    webglAcceleration: true,
    wasmAcceleration: true,
    linearize: false,
    convertGrayscale: false,
    prevInputs: {},
    prevOutputs: {},
    emaMaps: {},
    degaussFrame: -1,
  };
}

it.each([
  [319, 239, 319, 239],
  [640, 360, 640, 360],
  [1280, 720, 640, 480],
  [321, 720, 640, 480],
])("keeps the FD7 sensor size for %i by %i", (w, h, width, height) => {
  expect(mavicaPlan(request(w, h), defaults)).toMatchObject({ width, height });
});

it("keeps native size changes, unsupported settings and other stages on the camera renderer", () => {
  const req = request(1280, 720);
  for (const options of [{ nativeVgaOutput: true }, { flashPower: NaN }, { quality: "other" }])
    expect(mavicaPlan(req, { ...defaults, ...options })).toBeNull();
  expect(mavicaPlan({ ...req, frameIndex: Infinity }, defaults)).toBeNull();
  expect(mavicaPlan({ ...req, chain: req.chain.concat(req.chain) }, defaults)).toBeNull();
});

it("takes the FD7 preview from the restored movie without retaining JPEG history", () => {
  const req = request(1280, 720);
  req.chain[0].previewSize = 96;
  const plan = planChain(req);
  expect(plan).toMatchObject({ width: 1280, height: 720 });
  expect(plan?.stages[0].preview).toEqual({ width: 96, height: 54 });
  expect(plan?.stages[0].history).toBeUndefined();
});
