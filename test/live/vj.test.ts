import { expect, it, vi, afterEach } from "vitest";
import { surface } from "@src/live/projection";
import { LiveSession } from "@src/live/session";
import { createTools, type WebMCPBindings } from "@src/webmcp/tools";
import { initialShow, submit, signalsAt, advance, takeover } from "@src/live/show";
import * as render from "utils/renderPreview";

const lfo = {
  action: "lfo",
  signal: "bass",
  shape: "triangle",
  beats: 4,
  phase: 0,
  depth: 0.8,
} as const;
const look = { action: "look" as const, filters: [{ name: "Posterize", options: { levels: 4 } }] };
const other = { action: "look" as const, filters: [{ name: "Invert" }] };
const rotate = { action: "play", mode: "rotate", every: 1, pool: [look, other] } as const;
let live: LiveSession;
afterEach(() => {
  live?.end();
  vi.restoreAllMocks();
  vi.useRealTimers();
});
function setup() {
  vi.useFakeTimers();
  let now = 0;
  const canvas = document.createElement("canvas");
  live = new LiveSession(
    () => ({ canvas, source: canvas, steps: [] }),
    () => now,
  );
  const dispose = vi.fn();
  vi.spyOn(render, "liveRenderer").mockImplementation(() => ({
    draw: async (frame) => ({
      canvas: frame.input,
      steps: frame.steps.map((s) => ({ name: s.name, ms: 1 })),
    }),
    dispose,
  }));
  const tools = createTools({ live } as WebMCPBindings);
  const run = async (args: object, name = "liveCue") =>
    tools.find((t) => t.name === "ditherer." + name)!.execute(args);
  const at = async (ms: number) => {
    now = ms;
    await vi.advanceTimersByTimeAsync(40);
    return live.read();
  };
  return { run, at, dispose };
}

it("checks a passage against its own look and timing before making any changes", async () => {
  const { run } = setup();
  const parameter = { action: "parameter", index: 0, option: "levels", target: 12, beats: 4 };
  for (const bad of [
    { ...parameter, index: 1 },
    { ...parameter, target: 900 },
    { ...look, when: "atBar", bar: 1 },
    { ...lfo, phase: -1 },
    { ...lfo, beats: 0 },
    { ...lfo, depth: 3 },
    { action: "midi" },
    { action: "cancel", id: 1 },
    { ...rotate, pool: [] },
    { ...rotate, pool: [{ action: "tempo" }] },
    { action: "pad", pad: 7 },
    { action: "media", media: "absent" },
  ]) {
    expect(
      await run({ key: "intro", cues: [{ action: "tempo", bpm: 100 }, look, bad] }, "livePassage"),
    ).toHaveProperty("error");
    expect(live.active()).toBe(false);
    expect(live.show.bpm).toBe(120);
  }
});
it("runs a silent passage once, then rotates after a full interval through agent silence", async () => {
  const { run, at } = setup();
  const args = {
    key: "intro",
    cues: [
      { action: "tempo", bpm: 120 },
      look,
      lfo,
      rotate,
      { action: "parameter", index: 0, option: "levels", target: 12, beats: 4, when: "nextBar" },
    ],
  };
  const receipt = await run(args, "livePassage");
  expect(receipt).toMatchObject({ ids: [1, 2, 3, 4, 5] });
  expect(await run(args, "livePassage")).toEqual(receipt);
  expect(
    await run(
      { ...args, cues: [{ bpm: 120, action: "tempo" }, ...args.cues.slice(1)] },
      "livePassage",
    ),
  ).toEqual(receipt);
  expect(await run({ ...args, cues: [lfo] }, "livePassage")).toHaveProperty("error");
  expect(live.show.queue).toHaveLength(1);
  await at(500);
  expect((await at(1000)).signals.bass).toMatchObject({ mode: "lfo", value: 0.8 });
  await at(2000);
  const middle = await at(3000);
  expect(middle.program?.filters[0].options.levels).toBe(8);
  expect(middle.energy[0].bass).toBeGreaterThan(0);
  expect(middle.automatic).toMatchObject({ driver: "agent", nextBar: 3 });
  expect((await at(4000)).filters).toEqual(["Invert"]);
  expect((await at(6000)).filters).toEqual(["Posterize"]);
  live.safety("takeover");
  expect((await at(8000)).filters).toEqual(["Posterize"]);
  expect(await run(rotate)).toHaveProperty("error");
  expect(await run(args, "livePassage")).toHaveProperty("error");
});
it("takeover cancels the rest of a passage but leaves a person's rotation running", async () => {
  const { run, at } = setup();
  await run(
    {
      key: "verse",
      cues: [
        look,
        { ...lfo, when: "nextBar" },
        { action: "blackout", on: true, when: "atBar", bar: 3 },
      ],
    },
    "livePassage",
  );
  await at(1000);
  live.cue({ ...rotate, pool: [look, other] });
  live.safety("takeover");
  expect(live.read().queue).toEqual([]);
  expect((await at(2000)).filters).toEqual(["Invert"]);
  expect((await at(4000)).output.blackout).toBe(false);
});
it("keeps a clocked source under a hand value across loss of audio and a stopped clock", () => {
  const feed = { rawMetrics: { bass: 1 }, normalizedMetrics: { bass: 1 }, detectedBpm: 100 };
  let s = submit(initialShow(0), { action: "source", source: "audio" }, "person", feed);
  s = submit(s, lfo, "agent", feed);
  expect(signalsAt(advance(s, 600), feed).bass.value).toBeCloseTo(0.4);
  s = submit(s, { action: "hold", signal: "bass", value: 0.2 }, "person");
  s = advance(s, 1200);
  expect(signalsAt(s).bass.value).toBe(0.2);
  s = submit(s, { action: "release", signal: "bass" }, "person");
  expect(signalsAt(s).bass.value).toBe(0.8);
  s = advance(submit(s, { action: "stop" }, "person"), 5000);
  expect(signalsAt(s).bass.value).toBe(0.8);
  expect(takeover(s).lfos.bass).toBeUndefined();
});
it("auditions privately, bounds repeated pictures and cancels automatic work on switch off", async () => {
  const { run, at, dispose } = setup();
  await run(look);
  await at(10);
  expect(await run({ preview: other, picture: true }, "liveState")).toMatchObject({
    preview: expect.stringContaining("data:image/"),
    picture: expect.stringContaining("data:image/"),
  });
  expect(await run({ preview: other }, "liveState")).toHaveProperty("error");
  expect(dispose).toHaveBeenCalledOnce();
  expect(live.read().filters).toEqual(["Posterize"]);
  await run(rotate);
  live.stopAgentWork();
  expect((await at(4000)).automatic.mode).toBe("hold");
  expect(live.show.agent).toBe("idle");
  live.end();
  expect(vi.getTimerCount()).toBe(0);
});

it("skips bad and over-budget automatic choices without ever presenting their frames", async () => {
  const { run, at } = setup();
  const seen: number[] = [];
  vi.mocked(render.liveRenderer).mockReturnValue({
    draw: async (frame) => {
      const name = frame.steps[0].name;
      const canvas = document.createElement("canvas");
      canvas.width = name === "Invert" ? 11 : name === "Grayscale" ? 12 : 13;
      return { canvas, steps: [{ name, ms: name === "Invert" ? 80 : 1 }] };
    },
    dispose: vi.fn(),
  });
  await run(look);
  const output = live.output!;
  const present = output.frame.bind(output);
  vi.spyOn(output, "frame").mockImplementation((canvas, id, show) => {
    seen.push(canvas.width);
    present(canvas, id, show);
  });
  await at(50);
  live.assign(2, other);
  await run({
    ...rotate,
    pool: [look, { action: "pad", pad: 2 }, { action: "look", filters: [{ name: "Grayscale" }] }],
  });
  expect(live.read().automatic.next).toMatchObject({ pad: 2 });
  const skipped = await at(2000);
  expect(skipped.filters).toEqual(["Posterize"]);
  expect(skipped.automatic.error).toMatch(/slow/);
  expect(live.cueError).toContain("Invert");
  expect(live.cueError).toContain("Pad 2");
  expect(seen).not.toContain(11);
  expect((await at(4000)).filters).toEqual(["Grayscale"]);
  expect(live.cueError).toBe("");
  expect(live.read().automatic.error).toBe("");
  live.assign(2, null);
  expect((await at(6000)).filters).toEqual(["Posterize"]);
  expect((await at(8000)).filters).toEqual(["Grayscale"]);
  expect(live.read().energy.map((v) => v.bar)).toEqual([2, 3, 4, 5]);
});

it("advances an LFO through a mapping, preserves a hand override and releases it", async () => {
  const { run, at } = setup();
  let levels: unknown;
  vi.mocked(render.liveRenderer).mockReturnValue({
    draw: async (frame) => {
      levels = frame.steps[0].options.levels;
      return { canvas: frame.input, steps: [] };
    },
    dispose: vi.fn(),
  });
  await run(
    {
      key: "bass",
      cues: [
        look,
        lfo,
        {
          action: "mapping",
          operation: "add",
          signal: "bass",
          index: 0,
          option: "levels",
          weight: 0.5,
        },
      ],
    },
    "livePassage",
  );
  await at(1000);
  expect(levels).toBe(16);
  live.cue({ action: "hold", signal: "bass", value: 0 });
  await at(1500);
  expect(levels).toBe(4);
  live.cue({ action: "release", signal: "bass" });
  await at(1500);
  expect(levels).toBe(10);
  await run({ action: "unlfo", signal: "bass" });
  const held = await at(1750);
  expect(held.signals.bass).toMatchObject({ mode: "hold", driver: "agent" });
  expect(levels).toBe(10);
  live.cue({ action: "release", signal: "bass" });
  await at(1800);
  expect(levels).toBe(4);
});

it("ends an in-flight audition on takeover without disturbing program playback", async () => {
  const { run, at } = setup();
  await run(look);
  await at(200);
  let finish!: () => void;
  const dispose = vi.fn();
  vi.mocked(render.liveRenderer).mockReturnValueOnce({
    draw: (frame) =>
      new Promise((resolve) => {
        finish = () => resolve({ canvas: frame.input, steps: [] });
      }),
    dispose,
  });
  const preview = run({ preview: other }, "liveState");
  expect(await run({ preview: look }, "liveState")).toHaveProperty("error");
  live.safety("takeover");
  expect(dispose).toHaveBeenCalledOnce();
  finish();
  expect(await preview).toHaveProperty("error");
  expect((await at(500)).filters).toEqual(["Posterize"]);
});

it("rejects a passage with a conflict at the same beat or a bad dependency in the queue", async () => {
  const { run } = setup();
  const second = { ...other, when: "nextBar" };
  const queued = await run(second);
  const before = live.read().queue;
  for (const cues of [
    [look, other],
    [{ action: "parameter", index: 0, option: "levels", target: 8, when: "inBars", bars: 2 }],
  ]) {
    expect(await run({ key: "dup", cues }, "livePassage")).toHaveProperty("error");
    expect(live.read().queue).toEqual(before);
  }
  expect(queued).toMatchObject({ status: "pending" });
});

it("keeps large cue bodies out of polls while returning the full request by id", async () => {
  const { run } = setup();
  const cue = { ...look, when: "nextBar" };
  await run({ key: "short", cues: [cue] }, "livePassage");
  const poll = live.read();
  expect(poll.queue[0].request).toMatchObject({ action: "look", filters: [{ name: "Posterize" }] });
  expect(JSON.stringify(poll.queue)).not.toContain("levels");
  expect(live.read(false, poll.queue[0].id).cue?.request).toEqual(cue);
});

it.each(["automatic", "manual"])(
  "warms a cold %s look privately and uses that worker on the bar",
  async (kind) => {
    const { run, at } = setup();
    const disposed = vi.fn();
    const workers: number[] = [];
    let serial = 0;
    vi.mocked(render.liveRenderer).mockImplementation(() => {
      const id = ++serial;
      let cold = true;
      return {
        dispose: disposed,
        draw: async (frame) => {
          const name = frame.steps[0].name;
          if (name === "Invert") workers.push(id);
          const ms = cold ? 150 : 2;
          cold = false;
          return { canvas: frame.input, steps: [{ name, ms }] };
        },
      };
    });
    await run(look);
    await at(100);
    if (kind === "automatic") await run(rotate);
    else live.cue({ ...other, when: "nextBar" });
    expect((await at(1000)).filters).toEqual(["Posterize"]);
    expect(workers.length).toBeGreaterThan(0);
    expect(workers[0]).not.toBe(1);
    const samples = workers.length;
    expect((await at(2000)).filters).toEqual(["Invert"]);
    expect(workers.length).toBeGreaterThan(samples);
    expect(new Set(workers).size).toBe(1);
    live.end();
    expect(disposed).toHaveBeenCalledTimes(serial);
  },
);

it("drops a failed cue notice when a later queued choice lands and retains its result", async () => {
  const { run, at } = setup();
  await run({ ...look, when: "nextBar" });
  const bad = live.cue({ action: "pad", pad: 4 })!;
  expect(live.cueError).toContain("Empty pad");
  await at(2000);
  expect(live.cueError).toBe("");
  expect(live.read(false, bad.id).cue).toMatchObject({
    status: "failed",
    error: expect.stringContaining("Empty pad"),
  });
});

it("stops agent parameter ramps on takeover while keeping the current look", async () => {
  const { run, at } = setup();
  await run(look);
  await run({ action: "parameter", index: 0, option: "levels", target: 12, beats: 4 });
  const current = await at(1000);
  expect(current.program?.filters[0].options.levels).toBe(8);
  live.safety("takeover");
  expect((await at(4000)).program?.filters[0].options.levels).toBe(8);
});

it("continues presenting the current look while a shader is compiling, and drops a late result on takeover", async () => {
  const { run, at } = setup();
  await run(look);
  await at(100);
  let finish!: () => void;
  const disposed = vi.fn();
  vi.mocked(render.liveRenderer).mockReturnValueOnce({
    dispose: disposed,
    draw: (frame) =>
      new Promise((resolve) => {
        finish = () => resolve({ canvas: frame.input, steps: [{ name: "Invert", ms: 1 }] });
      }),
  });
  const present = vi.spyOn(live.output!, "frame");
  await run(rotate);
  await at(1500);
  const draws = present.mock.calls.length;
  expect(draws).toBeGreaterThan(0);
  expect((await at(2100)).filters).toEqual(["Posterize"]);
  expect(present.mock.calls.length).toBeGreaterThan(draws);
  live.safety("takeover");
  expect(disposed).toHaveBeenCalledOnce();
  finish();
  expect((await at(3000)).filters).toEqual(["Posterize"]);
  expect(live.cueError).toBe("");
});

it("clears a late bar notice after a previously scheduled look succeeds", async () => {
  const { run, at } = setup();
  await run({ ...look, when: "nextBar" });
  await run({ ...other, when: "atBar", bar: 1 });
  expect(live.cueError).toMatch(/bar has already started/);
  await at(2050);
  expect(live.cueError).toBe("");
});

it("keeps code out of routine polls, ramps a shader knob and holds the last good shader after a compile error", async () => {
  const { run, at } = setup();
  const { approve } = await import("utils/codeReview");
  const shader = "vec3 shade(vec2 p){return src(p) * u_knob1;}";
  const broken = "vec3 shade(vec2 p){\n return missing;\n}";
  for (const text of [shader, broken]) approve({ kind: "Custom shader", text });
  vi.mocked(render.liveRenderer).mockImplementation(() => ({
    draw: async (frame) => {
      if (frame.steps[0]?.options.shader === broken)
        throw new Error("Custom shader: Line 2: unknown name");
      return { canvas: frame.input, steps: [{ name: "Custom shader", ms: 1 }] };
    },
    dispose: vi.fn(),
  }));
  const custom = {
    action: "look",
    filters: [{ name: "Custom shader", options: { shader, knob1: 0 } }],
  };
  const parameter = { action: "parameter", index: 0, option: "knob1", target: 1, beats: 4 };
  await run(
    { key: "custom", cues: [custom, parameter, { ...rotate, pool: [custom, other] }] },
    "livePassage",
  );
  const middle = await at(1000);
  expect(middle.program?.filters[0].options.knob1).toBeCloseTo(0.5);
  expect(JSON.stringify(middle)).not.toContain(shader);
  expect(live.playing?.filters[0].options.shader).toBe(shader);
  const { id } = (await run({
    action: "parameter",
    index: 0,
    option: "shader",
    target: broken,
  })) as { id: number };
  await at(1100);
  expect(live.read(false, id).cue).toMatchObject({
    status: "failed",
    error: expect.stringContaining("Line 2"),
  });
  expect((await at(1500)).program?.filters[0].options.knob1).toBeCloseTo(0.75);
  expect(live.playing?.filters[0].options.shader).toBe(shader);
});

it("does not cut to an unfiltered picture when the new shader hits the worker deadline", async () => {
  const { run, at } = setup();
  vi.mocked(render.liveRenderer).mockImplementation(() => ({
    draw: async (frame) => {
      if (frame.steps[0]?.name === "Custom shader")
        throw Object.assign(new Error("Worker timeout after 1000ms"), {
          name: "WorkerFailure",
          step: 0,
        });
      return { canvas: frame.input, steps: frame.steps.map((s) => ({ name: s.name, ms: 1 })) };
    },
    dispose: vi.fn(),
  }));
  await run(other);
  await at(100);
  const { id } = (await run({ action: "look", filters: [{ name: "Custom shader" }] })) as {
    id: number;
  };
  expect((await at(200)).filters).toEqual(["Invert"]);
  expect(live.read(false, id).cue).toMatchObject({
    status: "failed",
    error: expect.stringContaining("Custom shader"),
  });
});

it("stages two looks on one beat, mixes on the clock and freezes the fader on takeover", async () => {
  const { run, at } = setup();
  for (const bad of [
    { action: "fader", value: 2 },
    { ...look, deck: "C" },
    { ...look, effect: { type: "custom", shader: "vec3 shade(vec2 p){return src(p);}" } },
  ])
    expect(await run(bad)).toHaveProperty("error");
  expect(
    await run(
      {
        key: "decks",
        cues: [
          { ...look, deck: "A" },
          { ...other, deck: "B" },
          { action: "fader", value: 1, when: "nextBeat", beats: 2, effect: { type: "wipe" } },
        ],
      },
      "livePassage",
    ),
  ).toMatchObject({ ids: [1, 2, 3] });
  expect((await at(200)).decks).toMatchObject({
    value: 0,
    A: { filters: ["Posterize"] },
    B: { filters: ["Invert"] },
  });
  expect((await at(1000)).decks?.value).toBeCloseTo(0.5);
  live.safety("takeover");
  expect((await at(2000)).decks?.value).toBeCloseTo(0.5);
  expect(await run({ action: "fader", value: 1 })).toHaveProperty("error");
  live.cue({ action: "fader", value: 0, beats: 2 });
  await at(2500);
  live.cue({ action: "fader", value: 0.7 });
  expect((await at(4000)).decks?.value).toBe(0.7);
});

it.each([0.6, 1])("a failure at %s leaves only already public pixels on air", async (value) => {
  const { run, at } = setup();
  let broken = false;
  vi.mocked(render.liveRenderer).mockImplementation(() => ({
    dispose: vi.fn(),
    draw: async (frame) => {
      if (broken && frame.steps[0].name === "Invert") throw new Error("Source disconnected");
      return { canvas: frame.input, steps: frame.steps.map((s) => ({ ms: 2, name: s.name })) };
    },
  }));
  await run(look);
  await run({ ...other, deck: "B" });
  await at(100);
  await run({ action: "fader", value });
  expect((await at(200)).decks?.onAir).toBe(value === 1 ? "B" : "mix");
  broken = true;
  expect(await at(300)).toMatchObject({
    decks: { onAir: value === 1 ? "B" : "A", B: { ready: false } },
    warning: "Source disconnected",
  });
});
it("does not mix to a missing deck or let an armed auto move override a hand", async () => {
  const { run, at } = setup();
  expect(await run({ action: "fader", value: 1 })).toHaveProperty("error");
  await run({ ...other, deck: "B" });
  await at(100);
  live.autoMix();
  expect(live.show.queue).toHaveLength(1);
  live.move(0.35);
  expect((await at(1000)).decks?.value).toBe(0.35);
  expect(live.show.queue).toHaveLength(0);
});
it("rejects a conflicting passage without installing its good half", async () => {
  const { run } = setup();
  expect(
    await run(
      { key: "invalid", cues: [look, { action: "fader", value: 1, when: "nextBar" }] },
      "livePassage",
    ),
  ).toHaveProperty("error");
  expect(live.active()).toBe(false);
});
it("keeps pad effect and duration on the destination through a manual scrub", async () => {
  const { at } = setup();
  live.enable();
  live.assign(1, { ...other, effect: { type: "slide" }, transition: 3 });
  live.cueWaiting(1);
  await at(100);
  live.cue({
    action: "parameter",
    deck: "B",
    option: "@strength",
    index: 0,
    target: 50,
    transition: 0,
  });
  await at(200);
  expect(live.decks.auto()).toMatchObject({ value: 1, beats: 3, when: "nextBeat" });
  live.move(0.25);
  live.move(0.75);
  live.move(0.35);
  expect(live.read().decks).toMatchObject({ value: 0.35, effect: "slide" });
  live.cueWaiting(1);
  expect(live.cueError).toMatch(/privately/);
});

it("prepares the private deck now while live pad launches wait for the next bar", async () => {
  const { at } = setup();
  live.enable();
  live.assign(1, other);
  live.assign(2, look);
  live.quantize = "nextBar";
  live.cueWaiting(1);
  expect((await at(100)).decks?.B).toMatchObject({ ready: true, filters: ["Invert"] });
  expect(live.show.queue).toHaveLength(0);
  live.trigger(2);
  expect(live.show.queue[0]).toMatchObject({ bar: 2, request: { action: "pad", pad: 2 } });
});

it("does not change the waiting picture under a scheduled mix", async () => {
  const { at } = setup();
  live.enable();
  live.assign(1, other);
  live.assign(2, look);
  live.cueWaiting(1);
  await at(100);
  live.autoMix();
  live.cueWaiting(2);
  expect((await at(200)).decks?.B.filters).toEqual(["Invert"]);
  expect(live.cueError).toMatch(/mix/i);
  live.autoMix();
  expect(live.show.queue).toHaveLength(1);
});

it("keeps a mapped waiting deck out of private cueing until its surface is off", async () => {
  const { at } = setup();
  live.enable();
  live.assign(1, other);
  const map = live.output!.projection;
  vi.spyOn(map, "target", "get").mockReturnValue({ width: 800, height: 600, display: "test" });
  const layer = { ...surface(), source: "B" as const };
  map.edit([layer]);
  live.cueWaiting(1);
  expect((await at(100)).decks?.B.ready).toBe(false);
  expect(live.cueError).toMatch(/project/i);
  map.edit([{ ...layer, on: false }]);
  live.cueWaiting(1);
  expect((await at(200)).decks?.B.ready).toBe(true);
});
