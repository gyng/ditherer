import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LiveSession } from "@src/live/session";
import type { WorkerRequestMessage } from "workers/types";

// Use the real RPC timers and rendering path, controlling only script load and replies.
vi.mock("@gyng/ditherer-filters/client", async (original) => ({
  ...(await original<typeof import("@gyng/ditherer-filters/client")>()),
  USE_WORKER: true,
}));

const workers: DelayedWorker[] = [];
class DelayedWorker {
  constructor() {
    workers.push(this);
  }
  auto = false;
  terminate = vi.fn();
  onmessageerror?: () => void;
  onmessage?: (event: { data: unknown }) => void;
  frames: WorkerRequestMessage[] = [];
  postMessage(request: WorkerRequestMessage) {
    if (request.monitor) {
      this.frames.push(request);
      if (this.auto) this.reply();
    }
  }
  reply() {
    const request = this.frames.shift()!;
    this.onmessage!({
      data: {
        id: request.id,
        result: {
          ...request,
          stepTimes: request.chain.map((step) => ({ name: step.displayName, ms: 2 })),
        },
      },
    });
  }
}

const invert = { action: "look", filters: [{ name: "Invert" }] } as const;
let live: LiveSession;
beforeEach(() => {
  vi.useFakeTimers();
  workers.length = 0;
  vi.stubGlobal("Worker", DelayedWorker);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 2;
  live = new LiveSession(() => ({ canvas, source: canvas, steps: [] }));
});
afterEach(() => {
  live.end();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("starts on show entry and holds the picture and first pad for a six-second script load", async () => {
  expect(workers).toHaveLength(0);
  live.enable();
  expect(workers).toHaveLength(1);
  live.assign(1, invert);
  const present = vi.spyOn(live.output!, "frame");
  live.trigger(1);
  await vi.advanceTimersByTimeAsync(6000);
  expect(live.read()).toMatchObject({
    warning: expect.stringMatching(/getting ready/i),
    output: { ready: true },
  });
  expect(live.show.results.at(-1)?.status).toBe("rendering");
  expect(present).not.toHaveBeenCalled();
  expect(workers).toHaveLength(1);
  workers[0].onmessage!({ data: { ready: true } });
  await vi.advanceTimersByTimeAsync(500);
  expect(live.warning).toBe("");
  expect(live.show.results.at(-1)?.status).toBe("rendering");
  workers[0].reply();
  await vi.advanceTimersByTimeAsync(0);
  expect(live.show.results.at(-1)?.status).toBe("done");
  expect(live.warning).toBe("");
  expect(present).toHaveBeenCalledOnce();
  live.end();
  expect(workers[0].terminate).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

it("gives an audition and a scheduled look their own startup allowance", async () => {
  live.enable();
  live.cue({ action: "look", filters: [{ name: "Posterize" }] });
  await vi.advanceTimersByTimeAsync(20);
  workers[0].reply();
  await vi.advanceTimersByTimeAsync(0);
  workers[0].auto = true;
  const cue = live.cue({ ...invert, when: "nextBeat" })!;
  const preview = expect(live.preview(invert)).resolves.toMatch(/^data:image/);
  const [, standby, audition] = workers;
  await vi.advanceTimersByTimeAsync(6000);
  expect(standby.terminate).not.toHaveBeenCalled();
  expect(audition.terminate).not.toHaveBeenCalled();
  expect(live.read(false, cue.id)).toMatchObject({
    cue: { status: "rendering" },
    warning: expect.stringMatching(/getting ready/i),
  });
  audition.reply();
  await preview;
  standby.reply();
  await vi.advanceTimersByTimeAsync(20);
  standby.reply();
  await vi.advanceTimersByTimeAsync(0);
  expect(live.read(false, cue.id)).toMatchObject({
    cue: { status: "done" },
    warning: "",
    filters: ["Invert"],
  });

  // The previous scene left a warm spare. Drop a reply on the new
  // renderer and recover without loading a fourth script.
  await vi.advanceTimersByTimeAsync(20);
  standby.onmessageerror!();
  await vi.advanceTimersByTimeAsync(40);
  expect(standby.terminate).toHaveBeenCalledOnce();
  expect(workers).toHaveLength(3);
  expect(live.read()).toMatchObject({ filters: ["Invert"], warning: "" });
  live.end();
  for (const worker of workers) expect(worker.terminate).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

it("keeps the picture through cold preparation and each first step of Amber Terminal", async () => {
  live.enable();
  live.assign(1, { action: "look", preset: "Amber Terminal" });
  const present = vi.spyOn(live.output!, "frame");
  live.trigger(1);
  await vi.advanceTimersByTimeAsync(20);
  const worker = workers[0];
  worker.onmessage!({ data: { ready: true } });
  await vi.advanceTimersByTimeAsync(1500);
  const request = worker.frames[0];
  for (const step of request.chain.keys()) {
    worker.onmessage?.({ data: { id: request.id, step } });
    await vi.advanceTimersByTimeAsync(2200);
  }
  expect(worker.terminate).not.toHaveBeenCalled();
  expect(live.show.results.at(-1)?.status).toBe("rendering");
  expect(present).not.toHaveBeenCalled();
  worker.reply();
  await vi.advanceTimersByTimeAsync(0);
  expect(live.read().filters).toEqual(["Ordered", "Scanline", "Bloom"]);
  expect(live.show.results.at(-1)?.status).toBe("done");
  expect(present).toHaveBeenCalledOnce();
});

it("names a stuck cold step, retains the old picture and gives the next press a fresh start", async () => {
  live.enable();
  live.assign(1, { action: "look", preset: "Amber Terminal" });
  const present = vi.spyOn(live.output!, "frame");
  live.trigger(1);
  await vi.advanceTimersByTimeAsync(20);
  const stuck = workers[0];
  stuck.onmessage!({ data: { id: stuck.frames[0].id, step: 2 } });
  await vi.advanceTimersByTimeAsync(11000);
  expect(stuck.terminate).toHaveBeenCalledOnce();
  expect(live.show.results.at(-1)).toMatchObject({
    status: "failed",
    error: expect.stringContaining("Bloom"),
  });
  expect(live.warning).not.toMatch(/recovering/i);
  expect(present).not.toHaveBeenCalled();
  live.trigger(1);
  await vi.advanceTimersByTimeAsync(20);
  const fresh = workers[1];
  fresh.onmessage!({ data: { id: fresh.frames[0].id, step: 0 } });
  await vi.advanceTimersByTimeAsync(2000);
  fresh.reply();
  await vi.advanceTimersByTimeAsync(0);
  expect(live.show.results.at(-1)?.status).toBe("done");
  expect(live.cueError).toBe("");
  expect(present).toHaveBeenCalledOnce();
});
it("a stalled private deck cannot hold up completed foreground frames", async () => {
  live.enable();
  live.cue(invert);
  workers[0].auto = true;
  await vi.advanceTimersByTimeAsync(48);
  const present = vi.spyOn(live.output!, "frame");
  live.cue({ ...invert, deck: "B" });
  await vi.advanceTimersByTimeAsync(100);
  expect(workers[1].frames).toHaveLength(1);
  expect(present.mock.calls.length).toBeGreaterThan(3);
  expect(live.read().decks).toMatchObject({ onAir: "A", B: { ready: false } });
  live.end();
  expect(workers[1].terminate).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

it.each([1920, 3840])("keeps a %i-wide editor picture native on air and after a mix", (width) => {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = (width * 9) / 16;
  live = new LiveSession(() => ({ canvas, source: canvas, steps: [] }));
  live.enable();
  const output = live.output!;
  expect(output.picture.width).toBe(width);
  const square = document.createElement("canvas");
  square.width = square.height = 720;
  live.decks.frame("B", square, "square", 0);
  live.move(0.5);
  live.decks.paint(live.show);
  expect(output.picture).toMatchObject({ width: 1920, height: 1080 });
  live.move(1);
  live.decks.paint(live.show);
  expect(output.picture).toMatchObject({ width: 720, height: 720 });
  expect(live.decks.picture("A").width).toBeLessThanOrEqual(1920);
  live.move(0);
  live.decks.paint(live.show);
  expect(output.picture).toMatchObject({ width, height: canvas.height });
  live.end();
  expect(canvas.width).toBe(width);
});
