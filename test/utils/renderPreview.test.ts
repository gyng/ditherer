import { expect, it, vi, beforeEach } from "vitest";
import { renderPreview, type PreviewFrame } from "utils/renderPreview";
const run = vi.hoisted(() => vi.fn());
vi.mock("@gyng/ditherer-filters/client", () => ({
  USE_WORKER: true,
  createFilterWorker: () => ({ run }),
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
