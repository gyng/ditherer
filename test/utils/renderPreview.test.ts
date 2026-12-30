import { expect, it, vi, beforeEach, afterEach } from "vitest";
import {
  liveRenderer,
  renderPreview,
  stagePreviewHistory,
  type PreviewFrame,
} from "utils/renderPreview";
const run = vi.hoisted(() => vi.fn());
vi.mock("@gyng/ditherer-filters/client", () => ({
  USE_WORKER: true,
  createFilterWorker: () => ({ run, warm: vi.fn(), dispose: vi.fn() }),
}));
const step = vi.fn();
function preview(): PreviewFrame {
  const input = document.createElement("canvas");
  input.width = input.height = 1;
  return {
    input,
    history: new Map(),
    frameIndex: 0,
    isAnimating: false,
    hasVideoInput: false,
    steps: [
      {
        name: "Test",
        options: {},
        filter: { name: "Test", func: step, options: {}, optionTypes: {}, defaults: {} },
      },
    ],
  };
}
const result = {
  width: 1,
  height: 1,
  imageData: new ArrayBuffer(4),
  prevOutputs: {},
  prevInputs: {},
  emaMaps: {},
  stepTimes: [],
};
const crash = Object.assign(new Error("Worker crashed"), { name: "WorkerFailure", step: 0 });
beforeEach(() => {
  run.mockReset();
  step.mockReset();
});

it("sends the source timestamp and playback position to the preview worker", async () => {
  run.mockResolvedValueOnce(result);
  await renderPreview({ ...preview(), mediaTime: 0.25, playbackTime: 0.26 });
  expect(run.mock.calls[0][0]).toMatchObject({ mediaTime: 0.25, playbackTime: 0.26 });
});

it("rebuilds transferred input once after a crash and requests per-step progress", async () => {
  run.mockRejectedValueOnce(crash).mockResolvedValueOnce(result);
  await expect(renderPreview(preview())).resolves.toBeInstanceOf(HTMLCanvasElement);
  expect(run).toHaveBeenCalledTimes(2);
  expect(run.mock.calls[0][0]).toMatchObject({ progress: true });
  expect(run.mock.calls[1][0].imageData).not.toBe(run.mock.calls[0][0].imageData);
});

it("bounds a failing preview, never replays it on the page and releases the queue", async () => {
  run.mockRejectedValueOnce(crash).mockRejectedValueOnce(crash).mockResolvedValueOnce(result);
  const failed = renderPreview(preview());
  const next = renderPreview(preview());
  await expect(failed).rejects.toThrow("Worker crashed");
  await expect(next).resolves.toBeInstanceOf(HTMLCanvasElement);
  expect(step).not.toHaveBeenCalled();
  expect(run).toHaveBeenCalledTimes(3);
});

it("uses the editor's color settings in previews", async () => {
  run.mockResolvedValueOnce(result);
  const settings = {
    linearize: true,
    convertGrayscale: true,
    webglAcceleration: false,
    wasmAcceleration: false,
  };
  await renderPreview({ ...preview(), colors: settings });
  expect(run.mock.calls[0][0]).toMatchObject(settings);
});
it("does not keep restarting a blocked preview worker for each queued thumbnail", async () => {
  const blocked = Object.assign(new Error("Worker crashed"), {
    name: "WorkerFailure",
    startup: true,
  });
  run.mockRejectedValue(blocked);
  await expect(renderPreview(preview())).rejects.toThrow();
  await expect(renderPreview(preview())).rejects.toThrow();
  expect(run).toHaveBeenCalledTimes(2);
  expect(step).not.toHaveBeenCalled();
});

afterEach(() => vi.unstubAllGlobals());

const liveFrame = () => {
  const frame = preview();
  frame.input.width = 640;
  frame.input.height = 480;
  frame.isAnimating = frame.hasVideoInput = true;
  frame.steps[0].filter.history = {};
  return frame;
};
const accepted = {
  ...result,
  bitmapEligible: true,
  stepTimes: [{ name: "Test", ms: 2, backend: "WebGPU" }],
};

it("uses snapshots only after an eligible Live video draw and releases them", async () => {
  const input = { close: vi.fn() },
    output = Object.assign(document.createElement("canvas"), { close: vi.fn() });
  const create = vi.fn(async () => input);
  vi.stubGlobal("createImageBitmap", create);
  const renderer = liveRenderer();
  const frame = liveFrame();
  run.mockResolvedValueOnce(accepted).mockResolvedValueOnce({ ...accepted, bitmap: output });
  await renderer.draw(frame);
  expect(create).not.toHaveBeenCalled();
  await renderer.draw(frame);
  expect(run.mock.calls[1][0].inputBitmap).toBe(input);
  expect(input.close).toHaveBeenCalledOnce();
  expect(output.close).toHaveBeenCalledOnce();
  renderer.dispose();
});

it("keeps Live transitions, stills and history-dependent filters on pixels", async () => {
  const create = vi.fn();
  vi.stubGlobal("createImageBitmap", create);
  const renderer = liveRenderer();
  const frame = liveFrame();
  run.mockResolvedValue(accepted);
  await renderer.draw(frame);
  await renderer.draw({ ...frame, transition: true });
  await renderer.draw({ ...frame, hasVideoInput: false });
  frame.steps[0].filter.history = { prevOutput: true };
  await renderer.draw(frame);
  expect(create).not.toHaveBeenCalled();
  renderer.dispose();
});

it("cannot revive a disposed Live worker while its video snapshot is pending", async () => {
  const image = { close: vi.fn() };
  vi.stubGlobal("createImageBitmap", async () => image);
  const renderer = liveRenderer();
  const frame = liveFrame();
  run.mockResolvedValue(accepted);
  await renderer.draw(frame);
  const pending = renderer.draw(frame);
  renderer.dispose();
  await expect(pending).rejects.toThrow();
  expect(image.close).toHaveBeenCalledOnce();
  expect(run).toHaveBeenCalledTimes(1);
});

it("closes a rejected Live bitmap without committing stale temporal data", async () => {
  const output = { close: vi.fn() };
  const frame = liveFrame();
  run.mockResolvedValue({ ...result, bitmap: output });
  const renderer = liveRenderer();
  await expect(renderer.draw(frame)).rejects.toThrow();
  expect(output.close).toHaveBeenCalledOnce();
  expect(frame.history.size).toBe(0);
  renderer.dispose();
});

it("keeps Live history with a step through bypass, replacement and a new cue", async () => {
  const renderer = liveRenderer();
  const frame = preview();
  frame.isAnimating = frame.hasVideoInput = true;
  const tracked = { ...frame.steps[0], id: "show-1", place: 1 };
  tracked.filter.history = { prevInput: true };
  const lead = { ...tracked, id: "show-0", place: 0 };
  const draw = async (first: boolean, step = tracked) => {
    frame.steps = first ? [lead, step] : [step];
    run.mockImplementationOnce(async ({ chain }) => ({
      ...result,
      stepTimes: chain.map(({ displayName }) => ({ name: displayName, ms: 1 })),
      prevInputs: Object.fromEntries(
        chain.map(({ id, place }) => [id, Uint8Array.of(place, 0, 0, 255).buffer]),
      ),
    }));
    await renderer.draw(frame);
    const req = run.mock.calls.at(-1)![0];
    const id = req.chain.at(-1).id;
    return { id, last: req.prevInputs[id] && new Uint8Array(req.prevInputs[id])[0] };
  };
  try {
    const initial = await draw(true);
    frame.history = stagePreviewHistory(frame.history);
    expect(await draw(false)).toEqual({ id: initial.id, last: 1 });
    expect(await draw(true)).toEqual({ id: initial.id, last: 1 });
    const replacement = await draw(false, { ...tracked, id: "other" });
    expect(replacement.id).not.toBe(initial.id);
    expect(replacement.last).toBeUndefined();
    frame.history = new Map();
    const restarted = await draw(true);
    expect(restarted.id).not.toBe(initial.id);
    expect(restarted.last).toBeUndefined();
  } finally {
    renderer.dispose();
  }
});

it("feeds Live the filter's own pixels before strength mixing on the next draw", async () => {
  const renderer = liveRenderer();
  const frame = preview();
  frame.isAnimating = frame.hasVideoInput = true;
  frame.steps[0].filter.history = { prevInput: true, prevOutput: true };
  frame.steps[0].mix = { strength: 0.5 };
  const input = Uint8Array.of(10, 0, 0, 255);
  const worked = Uint8Array.of(210, 0, 0, 255);
  const mixed = Uint8Array.of(110, 0, 0, 255);
  run.mockImplementation(async ({ chain: [{ id }] }) => ({
    ...result,
    imageData: mixed.buffer,
    stepTimes: [{ name: "Test", ms: 1 }],
    prevInputs: { [id]: input.buffer },
    prevOutputs: { [id]: { width: 1, height: 1, imageData: mixed.buffer, worked: worked.buffer } },
  }));
  try {
    await renderer.draw(frame);
    await renderer.draw({ ...frame, frameIndex: 1 });
    const next = run.mock.calls[1][0];
    const { id } = next.chain[0];
    expect(new Uint8Array(next.prevInputs[id])).toEqual(input);
    expect(new Uint8Array(next.prevOutputs[id])).toEqual(worked);
  } finally {
    renderer.dispose();
  }
});

it("transfers owned history copies, preserving the previous Live frame on failure", async () => {
  const renderer = liveRenderer();
  const frame = liveFrame();
  frame.steps[0].filter.history = { prevOutput: true, prevInput: true, ema: true };
  const prior = {
    input: new Uint8ClampedArray(4),
    output: new Uint8ClampedArray(4),
    ema: new Float32Array(4),
  };
  frame.history.set(0, prior);
  run.mockRejectedValueOnce(crash);
  await expect(renderer.draw(frame)).rejects.toThrow("Worker crashed");
  const [request, transfer] = run.mock.calls[0];
  expect(transfer).toHaveLength(4);
  const { id } = request.chain[0];
  for (const bytes of [
    request.imageData,
    request.prevInputs[id],
    request.prevOutputs[id],
    request.emaMaps[id],
  ])
    expect(transfer).toContain(bytes);
  for (const original of Object.values(prior)) expect(transfer).not.toContain(original.buffer);
  expect(frame.history.get(0)).toBe(prior);
  renderer.dispose();
});
