// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import { planChain } from "../../packages/ditherer-filters/src/gpu/chain";
import { selectRenderer } from "../../packages/ditherer-filters/src/gpu/selection";
import type {
  WorkerFilterRequest,
  WorkerFilterResult,
} from "../../packages/ditherer-filters/src/workers/types";

afterEach(() => vi.restoreAllMocks());
const step = (name: string) => ({ id: name, filterName: name, displayName: name, options: {} });
function video(...names: string[]): WorkerFilterRequest {
  return {
    chain: names.map(step),
    width: 640,
    height: 360,
    frameIndex: 2,
    isAnimating: true,
    hasVideoInput: true,
    imageData: new ArrayBuffer(0),
    stepOutputs: false,
    webglAcceleration: true,
    wasmAcceleration: true,
    linearize: true,
    convertGrayscale: false,
    prevInputs: {},
    prevOutputs: {},
    emaMaps: {},
    degaussFrame: -2147483648,
  };
}
it("only moves the beam composite into a compatible video pipeline", () => {
  const vector = "Vector Display";
  const request = video(vector, "Vignette");
  expect(planChain(request)).toBeTruthy();
  for (const opts of [{ stepOutputs: true }, { hasVideoInput: false }, { isAnimating: false }])
    expect(planChain({ ...request, ...opts })).toBeNull();
  expect(planChain(video("Invert", vector))).toBeNull();
  expect(planChain(video(vector, "Ordered"))).toBeNull();
  expect(planChain(video(vector, "After-Image"))).toBeNull();
  const indexed = video(vector, "Vignette");
  indexed.chain[1].options = { palette: { name: "nearest", options: { levels: 4 } } };
  expect(planChain(indexed)).toBeNull();
  request.chain[0].resolution = 0.5;
  expect(planChain(request)).toBeNull();
});
it("leaves the original in place if shared drawing makes a trial too close", async () => {
  let now = 0;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  const result = { width: 1, height: 1, stepTimes: [] } as unknown as WorkerFilterResult;
  let active = 0;
  for (let i = 0; i < 12; i++)
    await selectRenderer({
      key: "vector shared setup",
      run: async () => {
        now += 20;
        return result;
      },
      draw: async (trial) => {
        if (!trial) active++;
        now += 2;
        return result;
      },
      sharedMs: () => 18,
      confirmed: (frame) => frame,
      sample: () => true,
      valid: () => true,
      transition: async () => true,
    });
  expect(active).toBe(0);
});
