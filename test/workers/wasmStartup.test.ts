// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import type { WorkerFilterRequest } from "../../packages/ditherer-filters/src/workers/types";

afterEach(() => {
  vi.useRealTimers();
  vi.doUnmock("../../packages/ditherer-filters/src/utils/index");
  vi.resetModules();
});

async function coldWorker() {
  const ready = Promise.withResolvers<boolean>();
  vi.doMock(import("../../packages/ditherer-filters/src/utils/index"), async (original) => ({
    ...(await original()),
    wasmReady: ready.promise,
  }));
  const { runWorkerFilterRequest } =
    await import("../../packages/ditherer-filters/src/workers/filterWorker");
  vi.useFakeTimers();
  const started: string[] = [];
  // Stop at the first canvas allocation. No need to render a whole picture
  // to see whether the worker starts the JS scan before WASM arrives.
  const draw = async (
    name: string,
    { width = 1280, height = 720, ...overrides }: Partial<WorkerFilterRequest> = {},
  ) => {
    const request = {
      width,
      height,
      chain: [{ id: "a", filterName: name, displayName: name, options: {} }],
      frameIndex: 7,
      isAnimating: true,
      hasVideoInput: true,
      stepOutputs: false,
      wasmAcceleration: true,
      webglAcceleration: true,
      linearize: false,
      convertGrayscale: false,
      imageData: new ArrayBuffer(width * height * 4),
      prevInputs: {},
      prevOutputs: {},
      emaMaps: {},
      degaussFrame: -2147483648,
      ...overrides,
    };
    const stop = new Error("Reached renderer");
    await runWorkerFilterRequest(request, () => {
      started.push(name);
      throw stop;
    }).catch((error) => {
      if (error !== stop) throw error;
    });
  };
  return { draw, started, ready };
}

it("lets large video diffusion start as soon as WASM loads", async () => {
  const { draw, started, ready } = await coldWorker();
  const first = draw("Floyd-Steinberg");
  await vi.advanceTimersByTimeAsync(12);
  expect(started).toEqual([]);
  ready.resolve(true);
  await vi.advanceTimersByTimeAsync(0);
  expect(started).toEqual(["Floyd-Steinberg"]);
  await first;
  expect(vi.getTimerCount()).toBe(0);
});

it("shares one bounded wait across filters and never delays later frames", async () => {
  const { draw, started, ready } = await coldWorker();
  const first = draw("Riemersma");
  await vi.advanceTimersByTimeAsync(30);
  const second = draw("Atkinson");
  expect(started).toEqual([]);
  await vi.advanceTimersByTimeAsync(70);
  expect(started).toEqual(["Riemersma", "Atkinson"]);
  const third = draw("Sierra lite");
  expect(started.at(-1)).toBe("Sierra lite");
  ready.resolve(true);
  await Promise.all([first, second, third]);
});

it("continues immediately if module initialization rejects", async () => {
  const { draw, started, ready } = await coldWorker();
  const first = draw("Burkes");
  expect(started).toEqual([]);
  ready.reject(new Error("WASM unavailable"));
  await vi.advanceTimersByTimeAsync(0);
  expect(started).toEqual(["Burkes"]);
  await first;
  expect(vi.getTimerCount()).toBe(0);
});

it("skips small, reduced, unrelated and disabled draws without using up the wait", async () => {
  const { draw, started, ready } = await coldWorker();
  const pending = [
    draw("Invert"),
    draw("Riemersma", { width: 160, height: 90 }),
    draw("Jarvis", { wasmAcceleration: false }),
    draw("Atkinson", { hasVideoInput: false }),
    draw("Sierra", {
      chain: [
        { id: "a", filterName: "Sierra", displayName: "Sierra", options: { perceptual: true } },
      ],
    }),
    draw("Floyd-Steinberg", {
      chain: [
        {
          id: "a",
          filterName: "Floyd-Steinberg",
          displayName: "Floyd",
          options: {},
          resolution: 0.2,
        },
      ],
    }),
    draw("Riemersma", { isAnimating: false, stepOutputs: true }),
  ];
  expect(started).toEqual([
    "Invert",
    "Riemersma",
    "Jarvis",
    "Atkinson",
    "Sierra",
    "Floyd-Steinberg",
  ]);
  ready.resolve(false);
  await Promise.all(pending);
});
