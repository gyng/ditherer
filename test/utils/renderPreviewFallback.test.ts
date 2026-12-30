import { expect, it, vi } from "vitest";
import { liveRenderer, renderPreview, type PreviewFrame } from "utils/renderPreview";

vi.mock("@gyng/ditherer-filters/client", () => ({ USE_WORKER: false }));

function preview(): PreviewFrame {
  const input = document.createElement("canvas");
  input.width = input.height = 1;
  return {
    input,
    history: new Map(),
    frameIndex: 2,
    isAnimating: true,
    hasVideoInput: true,
    steps: [
      {
        name: "Meter",
        place: 3,
        options: {},
        filter: {
          name: "Meter",
          temporal: true,
          history: { ema: true, prevInput: true },
          historyFor: ({ average }) => (average ? { ema: true } : {}),
          func: (picture) => picture,
        },
      },
    ],
  };
}

it("keeps the Live entry key stable when the budget bypasses an earlier step", async () => {
  const renderer = liveRenderer();
  const frame = preview();
  const keys: string[] = [];
  const main = { ...frame.steps[0], id: "second" };
  main.filter.func = (input, options) => {
    keys.push(String(options?._chainEntryId));
    return input;
  };
  const lead = {
    ...main,
    id: "first",
    place: 0,
    filter: { ...main.filter, func: (c: HTMLCanvasElement) => c },
  };
  try {
    await renderer.draw({ ...frame, steps: [lead, main] });
    await renderer.draw({ ...frame, steps: [main] });
    await renderer.draw({ ...frame, steps: [main], history: new Map() });
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
  } finally {
    renderer.dispose();
  }
});

it("skips readbacks for an idle effect and keeps only its active history on a workerless host", async () => {
  const frame = preview();
  const read = vi.spyOn(frame.input.getContext("2d")!, "getImageData");
  try {
    await renderPreview(frame);
    expect(read).not.toHaveBeenCalled();
    frame.steps[0].options.average = true;
    await renderPreview(frame);
    expect(frame.history.get(3)).toEqual({ ema: expect.any(Float32Array) });
    frame.steps[0].options.average = false;
    await renderPreview(frame);
    expect(frame.history.get(3)?.ema).toBeUndefined();
  } finally {
    read.mockRestore();
  }
});

it("keeps the last displayed average if a later Live step fails", async () => {
  const frame = preview();
  frame.steps[0].options.average = true;
  const previous = { ema: new Float32Array(4).fill(120) };
  frame.history.set(3, previous);
  frame.steps.push({
    name: "Interrupted",
    options: {},
    filter: {
      name: "Interrupted",
      history: {},
      func: async () => {
        throw Error("Interrupted");
      },
    },
  });
  const live = liveRenderer();
  try {
    await expect(live.draw(frame)).rejects.toThrow("Interrupted");
    expect(frame.history.get(3)).toBe(previous);
    expect(previous.ema[0]).toBe(120);
  } finally {
    live.dispose();
  }
});

it("discards a late frame when the show ended while the filter was drawing", async () => {
  const frame = preview();
  const waiting = Promise.withResolvers<HTMLCanvasElement>();
  frame.steps[0].options.average = true;
  frame.steps[0].filter.func = () => waiting.promise;
  const live = liveRenderer();
  const draw = live.draw(frame);
  live.dispose();
  waiting.resolve(frame.input);
  await expect(draw).rejects.toThrow("disposed");
  expect(frame.history.size).toBe(0);
});
