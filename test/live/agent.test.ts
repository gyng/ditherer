import * as render from "utils/renderPreview";
import { expect, it, vi } from "vitest";
import { LiveSession } from "@src/live/session";
import { createTools, type WebMCPBindings } from "@src/webmcp/tools";
import { getActiveAudioVizSnapshot, followsSound } from "utils/audioVizBridge";

it("plays a silent set through WebMCP, including edits, late calls, silence and permanent takeover", async () => {
  let now = 0;
  const canvas = document.createElement("canvas");
  const live = new LiveSession(
    () => ({ canvas, source: canvas, steps: [] }),
    () => now,
  );
  const tools = createTools({ live } as WebMCPBindings);
  const run = async (args: unknown, name = "liveCue") =>
    (await tools.find((t) => t.name === "ditherer." + name)!.execute(args)) as Record<
      string,
      unknown
    >;
  const before = getActiveAudioVizSnapshot();
  vi.useFakeTimers();
  try {
    for (const invalid of [
      null,
      [],
      { action: "tempo", bpm: Infinity },
      { action: "tempo", bpm: 0 },
      { action: "stop", when: "atBar" },
      { action: "pulse", signal: "bass", pattern: "1x", value: 1 },
      { action: "hold", signal: "notASignal", value: 0.3 },
      { action: "blackout", on: "true" },
      { action: "transition", beats: -1 },
      { action: "allow" },
      { action: "start", limit: 12 },
    ]) {
      expect(await run(invalid)).toHaveProperty("error");
    }
    expect(live.active()).toBe(false);
    expect(await run({ action: "window" })).toMatchObject({
      error: expect.stringContaining("Open output"),
    });
    expect(await run({ action: "tempo", bpm: 100 })).toMatchObject({ status: "done" });
    const ramp = await run({
      action: "ramp",
      signal: "level",
      value: 1,
      beats: 4,
      when: "atBar",
      bar: 3,
    });
    expect(
      await run({
        action: "ramp",
        signal: "level",
        value: 1,
        beats: 4,
        when: "nextBar",
        id: ramp.id,
      }),
    ).toMatchObject({ due: 4, id: ramp.id });
    const stop = await run({ action: "stop", when: "nextBeat" });
    await run({ action: "cancel", id: stop.id });
    await run({ action: "freeze", on: true, when: "atBar", bar: 3 });
    now = 3600;
    await vi.advanceTimersByTimeAsync(20);
    expect(getActiveAudioVizSnapshot().rawMetrics.level).toBeCloseTo(0.5);
    expect(
      followsSound({
        id: "a",
        enabled: true,
        audioMod: { connections: [{ target: "amount", weight: 1, metric: "level" }] },
      }),
    ).toBe(true);
    now = 9000;
    await vi.advanceTimersByTimeAsync(20);
    expect(await run({ id: ramp.id }, "liveState")).toMatchObject({
      clock: { bar: 4 },
      output: { freeze: true },
      cue: { status: "done" },
      queue: [],
      signals: { level: { value: 1, driver: "agent" } },
    });
    expect(await run({ action: "stop", when: "atBar", bar: 2 })).toHaveProperty("error");
    await run({ action: "blackout", on: true, when: "nextBeat" });
    live.safety("takeover");
    expect(await run({ action: "start" })).toHaveProperty("error");
    expect(live.show.queue).toEqual([]);
    live.end();
    expect(await run({ action: "start" })).toHaveProperty("error");
    expect(getActiveAudioVizSnapshot()).toBe(before);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    live.end();
    vi.useRealTimers();
  }
});

it("rehearses a pad set, lands a custom chain and beat ramp, and keeps playing after late media and takeover", async () => {
  const dispose = vi.fn();
  const renderer = vi.spyOn(render, "liveRenderer").mockReturnValue({
    starting: false,
    draw: async (frame) => ({ canvas: frame.input, steps: [] }),
    dispose,
  });
  let time = 0;
  const canvas = document.createElement("canvas");
  const live = new LiveSession(
    () => ({ canvas, source: canvas, steps: [] }),
    () => time,
  );
  const tools = createTools({ live } as WebMCPBindings);
  const call = async (args: object, name = "liveCue") =>
    (await tools.find((t) => t.name === "ditherer." + name)!.execute(args)) as Record<
      string,
      unknown
    >;
  vi.useFakeTimers();
  try {
    const filters = [{ name: "Posterize", options: { levels: 4 } }];
    expect(
      await call({ action: "assign", pad: 1, content: { action: "look", filters } }, "liveBin"),
    ).toHaveProperty("pads");
    await call({ action: "pad", pad: 1, when: "nextBeat" });
    const ramp = await call({
      action: "parameter",
      index: 0,
      option: "levels",
      target: 16,
      beats: 4,
      when: "nextBeat",
    });
    time = 1500;
    await vi.advanceTimersByTimeAsync(40);
    expect(live.read().program?.filters[0].options.levels).toBe(10);
    expect(await call({ id: ramp.id }, "liveState")).toMatchObject({ cue: { status: "done" } });
    const mapping = await call({
      action: "mapping",
      operation: "add",
      index: 0,
      option: "levels",
      signal: "bass",
      weight: 0.5,
      when: "nextBeat",
    });
    time = 2100;
    await vi.advanceTimersByTimeAsync(40);
    expect(await call({ id: mapping.id, mappings: true }, "liveState")).toMatchObject({
      cue: { status: "done" },
      mappings: { connections: [{ option: "levels", signal: "bass", weight: 0.5 }] },
    });
    const late = await call({ action: "media", media: "test:akiyo.mp4" });
    expect(late).toMatchObject({ status: "failed", error: expect.any(String) });
    time = 4000;
    await vi.advanceTimersByTimeAsync(40);
    expect(live.read().program?.filters[0].options.levels).toBe(16);
    expect(
      await call({ action: "look", filters, when: "nextBeat", transition: 17 }),
    ).toHaveProperty("error");
    await call({ action: "editor", when: "nextBar" });
    live.safety("takeover");
    expect(await call({ action: "clear", pad: 1 }, "liveBin")).toHaveProperty("error");
    expect(live.show.queue).toHaveLength(0);
  } finally {
    live.end();
    renderer.mockRestore();
    vi.useRealTimers();
  }
  expect(dispose).toHaveBeenCalledOnce();
});

it("reports an unshown look as superseded but composes parameters on the winning look", async () => {
  vi.useFakeTimers();
  const canvas = document.createElement("canvas");
  const renderer = vi.spyOn(render, "liveRenderer").mockReturnValue({
    draw: async (frame) => ({ canvas: frame.input, steps: [] }),
    dispose: vi.fn(),
  });
  const live = new LiveSession(() => ({ canvas, source: canvas, steps: [] }));
  try {
    const first = live.cue({ action: "look", preset: "Amber Terminal" }, "agent");
    const next = live.cue({ action: "look", filters: [{ name: "Posterize" }] }, "agent");
    live.cue({ action: "parameter", index: 0, option: "levels", target: 5 }, "agent");
    await vi.advanceTimersByTimeAsync(32);
    expect(live.read(false, first?.id).cue).toMatchObject({ status: "failed" });
    expect(live.read(false, next?.id).cue).toMatchObject({ status: "done" });
    expect(live.playing?.filters[0].options.levels).toBe(5);
  } finally {
    live.end();
    renderer.mockRestore();
    vi.useRealTimers();
  }
});

it("reports a skipped filter through liveState and restores the same step when affordable", async () => {
  vi.useFakeTimers();
  const canvas = document.createElement("canvas");
  let now = 0;
  const seen: string[][] = [];
  let feedback: number | undefined;
  const renderer = vi.spyOn(render, "liveRenderer").mockReturnValue({
    draw: async (frame) => {
      seen.push(frame.steps.map((s) => s.name));
      // Mark the afterglow of frames rendered with the expensive step.
      const id = frame.steps.at(-1)!.id!;
      feedback = frame.history.get(id)?.output?.[0];
      frame.history.set(id, { output: Uint8ClampedArray.of(frame.steps.length === 2 ? 255 : 0) });
      return {
        canvas: frame.input,
        steps: frame.steps.map((s) => ({
          name: s.name,
          ms: s.name === "Posterize" && now < 5000 ? 90 : 5,
        })),
      };
    },
    dispose: vi.fn(),
  });
  const live = new LiveSession(
    () => ({ canvas, source: canvas, steps: [] }),
    () => now,
  );
  const state = createTools({ live } as WebMCPBindings).find((t) => t.name.endsWith(".liveState"))!;
  try {
    live.cue(
      { action: "look", filters: [{ name: "Posterize" }, { name: "Phosphor decay" }] },
      "agent",
    );
    await vi.advanceTimersByTimeAsync(100);
    expect(seen.at(-1)).toEqual(["Phosphor decay"]);
    expect(await state.execute({})).toMatchObject({ skipped: [{ index: 0, name: "Posterize" }] });
    now = 3000;
    // A slow probe must not make the missing effect flash back for one frame.
    const presented = vi.spyOn(live.output!, "frame");
    await vi.advanceTimersByTimeAsync(16);
    expect(seen.at(-1)).toEqual(["Posterize", "Phosphor decay"]);
    expect(presented).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(16);
    expect(seen.at(-1)).toEqual(["Phosphor decay"]);
    expect(presented).toHaveBeenCalled();
    expect(feedback).toBe(0);
    now = 8000;
    await vi.advanceTimersByTimeAsync(40);
    expect(seen.at(-1)).toEqual(["Posterize", "Phosphor decay"]);
    expect(await state.execute({})).toMatchObject({ skipped: [] });
    expect(feedback).toBe(255);
  } finally {
    live.end();
    renderer.mockRestore();
    vi.useRealTimers();
  }
});

it("lets a bypassed manual look finish a renderer check without flashing the slow probes", async () => {
  vi.useFakeTimers();
  const canvas = document.createElement("canvas");
  let now = 0;
  let draws = 0;
  const renderer = vi.spyOn(render, "liveRenderer").mockReturnValue({
    draw: async (frame) => {
      draws++;
      const ready = draws >= 7;
      return {
        canvas: frame.input,
        steps: frame.steps.map(({ name }) => ({
          name,
          ms: ready ? 8 : 65,
          calibrating: draws >= 3 && !ready,
        })),
      };
    },
    dispose: vi.fn(),
  });
  const live = new LiveSession(
    () => ({ canvas, source: canvas, steps: [] }),
    () => now,
  );
  try {
    live.cue({ action: "look", filters: [{ name: "Posterize" }] }, "person");
    await vi.advanceTimersByTimeAsync(100);
    expect(live.read().skipped).toMatchObject([{ name: "Posterize" }]);
    const present = vi.spyOn(live.output!, "frame");
    for (let attempt = 0; attempt < 4; attempt++) {
      const [skipped] = live.read().skipped;
      expect(skipped.retry).toBeGreaterThan(now);
      now = skipped.retry;
      present.mockClear();
      await vi.advanceTimersByTimeAsync(16);
      if (attempt < 3) expect(present).not.toHaveBeenCalled();
    }
    expect(present).toHaveBeenCalled();
    expect(live.read().skipped).toEqual([]);
    expect(now).toBeLessThanOrEqual(2500);
  } finally {
    live.end();
    renderer.mockRestore();
    vi.useRealTimers();
  }
});

it("keeps the last good frame through worker and graphics failures and resumes a pending cue", async () => {
  vi.useFakeTimers();
  const canvas = document.createElement("canvas");
  let attempts = 0;
  const renderer = vi.spyOn(render, "liveRenderer").mockReturnValue({
    draw: async (frame) => {
      attempts++;
      if (attempts === 1)
        throw Object.assign(new Error("Worker crashed"), { name: "WorkerFailure" });
      if (attempts <= 10) throw new Error("Graphics context interrupted");
      return { canvas: frame.input, steps: [{ name: "Invert", ms: 1 }] };
    },
    dispose: vi.fn(),
  });
  const live = new LiveSession(() => ({ canvas, source: canvas, steps: [] }));
  try {
    const cue = live.cue({ action: "look", filters: [{ name: "Invert" }] }, "agent")!;
    const frame = vi.spyOn(live.output!, "frame");
    await vi.advanceTimersByTimeAsync(160);
    expect(frame).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(60);
    expect(frame).toHaveBeenCalled();
    expect(live.read(false, cue.id).cue?.status).toBe("done");
  } finally {
    live.end();
    renderer.mockRestore();
    vi.useRealTimers();
  }
});

it("a clip whose play promise never settles cannot block the current look or the next cue", async () => {
  vi.useFakeTimers();
  let now = 0;
  const canvas = document.createElement("canvas");
  const draw = vi.fn(async ({ input }) => ({ canvas: input, steps: [{ name: "Invert", ms: 1 }] }));
  const renderer = vi.spyOn(render, "liveRenderer").mockReturnValue({ draw, dispose: vi.fn() });
  const live = new LiveSession(
    () => ({ canvas, source: canvas, steps: [] }),
    () => now,
  );
  try {
    live.cue({ action: "look", filters: [{ name: "Invert" }] }, "agent");
    await vi.advanceTimersByTimeAsync(40);
    const video = document.createElement("video");
    Object.defineProperty(video, "readyState", { value: 3 });
    video.play = vi.fn(() => new Promise<void>(() => {}));
    video.pause = vi.fn();
    vi.spyOn(live.bin, "take").mockReturnValue({
      slot: { picture: video, id: "test:akiyo.mp4" },
      range: { begin: 0, out: 1, loop: true, speed: 1, start: 0 },
      ended: false,
    } as never);
    const cue = live.cue({ action: "media", media: "test:akiyo.mp4" }, "agent")!;
    const before = draw.mock.calls.length;
    await vi.advanceTimersByTimeAsync(64);
    expect(draw.mock.calls.length).toBeGreaterThan(before);
    now = 2300;
    await vi.advanceTimersByTimeAsync(32);
    expect(live.read(false, cue.id).cue).toMatchObject({ status: "failed" });
    const next = live.cue({ action: "look", filters: [{ name: "Invert" }] }, "agent")!;
    await vi.advanceTimersByTimeAsync(48);
    expect(live.read(false, next.id).cue).toMatchObject({ status: "done" });
  } finally {
    live.end();
    renderer.mockRestore();
    vi.useRealTimers();
  }
});

it("bypasses a slow step only on the audience copy of the editor", async () => {
  vi.useFakeTimers();
  const canvas = document.createElement("canvas");
  const { filterIndex } = await import("@gyng/ditherer-filters");
  const chain = [{ id: "a", displayName: "Invert", filter: filterIndex.Invert, enabled: true }];
  let now = 0,
    ms = 80;
  const live = new LiveSession(
    () => ({
      canvas,
      source: canvas,
      input: canvas,
      steps: [{ id: "a", name: "Invert", ms }],
      chain,
    }),
    () => now,
  );
  try {
    live.enable();
    live.frame();
    live.frame();
    await vi.advanceTimersByTimeAsync(40);
    expect(live.read().skipped).toMatchObject([{ name: "Invert" }]);
    expect(chain[0].enabled).toBe(true);
    ms = 3;
    now = 3000;
    live.frame();
    expect(live.read().skipped).toEqual([]);
  } finally {
    live.end();
    vi.useRealTimers();
  }
});
