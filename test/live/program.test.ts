import { expect, it, vi } from "vitest";
import { filterIndex } from "@gyng/ditherer-filters";
import type { WorkerFilterRequest } from "@gyng/ditherer-filters/client";
import { delayedSource } from "../../packages/ditherer-filters/src/filters/delay";
import { MediaBin } from "@src/live/media";
import type { Visual } from "@src/live/looks";
import { Program } from "@src/live/program";
import { initialShow } from "@src/live/show";

const run = vi.hoisted(() => vi.fn());
vi.mock("@gyng/ditherer-filters/client", () => ({
  USE_WORKER: true,
  createFilterWorker: () => ({ run, warm: vi.fn(), dispose: vi.fn() }),
}));

const entry = (id: string, name: string) => ({
  id,
  displayName: name,
  filter: filterIndex[name],
  enabled: true,
  audioMod: null,
});

function createProgram(...effects: string[]) {
  const input = document.createElement("canvas");
  input.width = input.height = 1;
  const editor = {
    source: input,
    input,
    canvas: input,
    chain: [entry("slow", "Invert"), ...effects.map((name, i) => entry(String(i), name))],
  };
  const present = vi.fn();
  const program = new Program(
    new MediaBin(),
    () => ({ ...editor, steps: [] }),
    vi.fn(),
    present,
    vi.fn(),
  );
  const follow = () =>
    program.follow(
      {
        ...editor,
        steps: editor.chain.map(({ id, displayName: name }) => ({
          id,
          name,
          ms: id === "slow" ? 80 : 1,
        })),
      },
      0,
    );
  return { editor, present, follow, program };
}

// Keep a slow editor step bypassed so Live draws its own copy of the chain.
function mirror(...effects: string[]) {
  const context = createProgram(...effects);
  context.follow();
  context.follow();
  expect(context.follow()).toBe(true);
  return context;
}

function reply({ chain }: WorkerFilterRequest) {
  return {
    width: 1,
    height: 1,
    imageData: new ArrayBuffer(4),
    prevInputs: {},
    emaMaps: {},
    prevOutputs: Object.fromEntries(
      chain.map(({ id }) => [id, { imageData: Uint8Array.of(42, 0, 0, 255).buffer }]),
    ),
    stepTimes: chain.map(({ displayName: name }) => ({ name, ms: 1 })),
  };
}

// Use Delay's real one-frame queue on a single red channel. The worker
// can finish writing to it before Live decides to discard a picture.
function delayedRed({ chain, frameIndex }: WorkerFilterRequest, value: number) {
  const place = chain.findIndex((step) => step.filterName === "Delay");
  const step = chain[place];
  const line = delayedSource(1, 1, 1, frameIndex, step.place ?? place, step.id)!;
  const displayed = line.pixels ? new Uint8Array(line.pixels)[0] : value;
  line.commit(new ImageData(Uint8ClampedArray.of(value, 0, 0, 255), 1, 1));
  return displayed;
}

it.each(["source", "filter", "remove and re-add"])(
  "retires the editor copy's old feedback on %s changes",
  async (change) => {
    const { editor, present, program, follow } = mirror("Phosphor Decay");
    const feedback: number[] = [];
    run.mockImplementation((request: WorkerFilterRequest) => {
      feedback.push(Object.keys(request.prevOutputs).length);
      return reply(request);
    });
    try {
      await program.draw(initialShow(0));
      follow();
      const pending = program.draw(initialShow(1));
      if (change === "source") editor.source = editor.input.cloneNode() as HTMLCanvasElement;
      if (change === "filter") editor.chain[1] = entry("0", "Analog Static");
      if (change === "remove and re-add") {
        const removed = editor.chain.pop()!;
        follow();
        editor.chain.push(removed);
      }
      follow();
      await pending;
      await program.draw(initialShow(2));
      expect(feedback).toEqual([0, 1, 0]);
      expect(present).toHaveBeenCalledTimes(2);
    } finally {
      program.dispose();
    }
  },
);

it("does not bypass a replacement because the previous filter was slow", () => {
  const { editor, program, follow } = mirror();
  try {
    editor.chain[0] = entry("slow", "Posterize");
    expect(follow()).toBe(false);
    expect(program.skipped).toEqual([]);
  } finally {
    program.dispose();
  }
});

it.each(["source", "parameter"])(
  "drops a cued look's unfinished frame after a %s change",
  async (change) => {
    const { editor, program, present } = createProgram();
    const cue = (id: number, request: Extract<Visual, { action: "look" | "parameter" }>) =>
      program.change(
        { id, request, driver: "person", due: 0, at: 0, status: "rendering" },
        request,
        initialShow(0),
      );
    const feedback: number[] = [];
    const delayed: number[] = [];
    run.mockImplementation((request: WorkerFilterRequest) => {
      feedback.push(Object.keys(request.prevOutputs).length);
      delayed.push(delayedRed(request, [7, 20, 255, 0][delayed.length]));
      return reply(request);
    });
    try {
      cue(1, {
        action: "look",
        filters: [{ name: "Posterize" }, { name: "Delay" }, { name: "Phosphor decay" }],
      });
      await program.draw(initialShow(0));
      await program.draw(initialShow(1));
      const pending = program.draw(initialShow(2));
      if (change === "source") editor.source = editor.input.cloneNode() as HTMLCanvasElement;
      else cue(2, { action: "parameter", index: 0, option: "levels", target: 5 });
      await pending;
      await program.draw(initialShow(3));
      expect(delayed).toEqual([7, 7, 20, 0]);
      expect(feedback).toEqual([0, 1, 1, change === "source" ? 0 : 1]);
      expect(present).toHaveBeenCalledTimes(3);
    } finally {
      program.dispose();
    }
  },
);

it("does not echo a rejected probe through a worker's private Delay timeline", async () => {
  const { program, present } = mirror("Posterize", "Delay");
  const visible: number[] = [];
  run.mockImplementation((request: WorkerFilterRequest) => {
    const result = reply(request);
    const costly = result.stepTimes.find((step) => step.name === "Posterize");
    if (costly) costly.ms = 90;
    visible.push(delayedRed(request, costly ? 255 : 0));
    return result;
  });
  try {
    for (const now of [0, 1, 2, 3, 4, 3000, 3001]) await program.draw(initialShow(now));
    expect(present).toHaveBeenCalledTimes(6);
    expect(visible.at(-1)).toBe(0);
  } finally {
    program.dispose();
  }
});
