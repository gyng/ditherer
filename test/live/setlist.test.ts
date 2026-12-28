import { expect, it, vi, afterEach } from "vitest";
import { readSections, queueSections } from "@src/live/setlist";
import { advance, initialShow, position, takeover } from "@src/live/show";
import { LiveSession } from "@src/live/session";
import { pack, unpack, deviceFiles } from "@src/live/sets";
import { createTools, type WebMCPBindings } from "@src/webmcp/tools";
vi.mock("@src/live/sets", async (original) => ({
  ...(await original<typeof import("@src/live/sets")>()),
  deviceFiles: vi.fn(async () => []),
}));
const look = { action: "look", preset: "Amber Terminal" };
const sections = [
  { name: "First", cues: [{ action: "pad", pad: 1 }, look], bpm: 60, bars: 2, transition: 2 },
  { name: "Second", cues: [look], bpm: 100 },
];
afterEach(() => {
  localStorage.clear();
  vi.useRealTimers();
});
it("validates old and new sets and rejects malformed code flags and impossible lengths", async () => {
  for (const invalid of [
    { bars: 1 },
    { bpm: 0 },
    { bars: 1.5 },
    { cues: [] },
    { effect: { type: "custom", shader: "x", allowed: true } },
    { cues: [{ action: "pad", pad: 9 }] },
  ]) {
    expect(() => readSections([{ ...sections[0], ...invalid }])).toThrow();
  }
  const pads = Array(8).fill(null);
  for (const list of [[], readSections(sections)]) {
    const blob = await pack(pads, [], list);
    const text = await new Promise<string>((resolve) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.readAsText(blob);
    });
    expect((await unpack({ size: blob.size, text: async () => text } as Blob)).sections).toEqual(
      list,
    );
  }
});
it("a delayed frame crosses section tempos exactly, personal timelines survive takeover", () => {
  const list = readSections(sections);
  const { show } = queueSections(initialShow(0), list, 0, "person", 2);
  expect(advance(show, 1999).bpm).toBe(120);
  const now = advance(takeover(show), 10000);
  expect(now.bpm).toBe(100);
  expect(position(now).bar).toBe(4);
  expect(now.results.filter((c) => c.request.action === "look")).toHaveLength(2);
});
it("checks missing assets and code, runs by hand and through tools, cancels agent work and preserves the device list", async () => {
  vi.useFakeTimers();
  let now = 0;
  const canvas = document.createElement("canvas");
  const live = new LiveSession(
    () => ({ canvas, source: canvas, steps: [] }),
    () => now,
  );
  const tools = createTools({ live } as WebMCPBindings);
  const run = async (input: object, name = "liveSetlist") =>
    (await tools.find((t) => t.name === "ditherer." + name)!.execute(input)) as Record<
      string,
      unknown
    >;
  try {
    live.enable();
    await live.loading;
    live.editSections([{ name: "Mine", cues: [look] }]);
    live.section(1);
    now = 2100;
    expect(live.read().setlist.current).toBe("Mine");
    expect(await run({ action: "replace", sections })).toMatchObject({
      issues: [expect.stringContaining("Empty pad")],
    });
    expect(await run({ action: "next" })).toHaveProperty("error");
    await run({ action: "assign", pad: 1, content: look }, "liveBin");
    expect(await run({ action: "check" })).toMatchObject({ issues: [] });
    expect(await run({ action: "jump", section: 1 })).toHaveProperty("ids");
    now = 4100;
    expect(live.read().setlist).toMatchObject({ current: "First", next: "Second", bar: 5 });
    now = 12100;
    expect(live.read().setlist.current).toBe("Second");
    await run({ action: "previous" });
    live.safety("takeover");
    expect(live.show.queue).toEqual([]);
    expect(await run({ action: "next" })).toHaveProperty("error");
    live.end();
    live.allow();
    live.enable();
    await live.loading;
    expect(live.sections[0].name).toBe("Mine");
    live.editSections([
      {
        name: "Broken",
        cues: [
          { action: "media", media: "missing" },
          { action: "look", saved: "missing" },
        ],
        effect: { type: "custom", shader: "vec3 shade(vec2 p){return vec3(.132);}" },
      },
    ]);
    expect(live.checkSections().length).toBeGreaterThanOrEqual(3);
    expect(deviceFiles).toHaveBeenCalled();
  } finally {
    live.end();
  }
});

it("protects personal storage if an agent replaces the list while a set file is saving", async () => {
  const live = new LiveSession(() => ({ canvas: null, source: null, steps: [] }));
  const mine = [{ name: "Personal", cues: [look] }];
  const imported = [{ name: "Imported", cues: [look] }];
  try {
    live.enable();
    await live.loading;
    live.editSections(mine);
    let complete!: (done: boolean) => void;
    vi.spyOn(live, "saveBin").mockImplementation(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    );
    const json = JSON.stringify({
      version: 3,
      sections: imported,
      pads: Array(8).fill(null),
      media: [],
    });
    const pending = live.loadSet({ size: json.length, text: async () => json } as File);
    await vi.waitFor(() => expect(live.saveBin).toHaveBeenCalled());
    live.editSections([{ name: "Agent", cues: [look] }], "agent");
    complete(true);
    await pending;
    expect(live.temporaryList).toBe(true);
    live.restoreList();
    expect(live.sections).toEqual(imported);
  } finally {
    live.end();
  }
});

it("keeps a long run out of polls and reads individual cues by id", async () => {
  const live = new LiveSession(
    () => ({ canvas: null, source: null, steps: [] }),
    () => 0,
  );
  try {
    live.enable();
    await live.loading;
    const sections = Array.from({ length: 32 }, (_, i) => ({
      name: String(i),
      bars: 4,
      bpm: 120,
      cues: [look, look, look, look],
    }));
    live.editSections(sections, "agent");
    const ids = live.section(1, "agent")!.ids;
    expect(ids.length).toBe(160);
    expect(JSON.stringify(live.read()).length).toBeLessThan(12000);
    expect(live.read(false, ids.at(-1)).cue?.request).toMatchObject(look);
    live.stopAgentWork();
    expect(live.show.queue).toEqual([]);
  } finally {
    live.end();
  }
});

it("requires approval of both a section shader and an embedded Program before scheduling", async () => {
  const live = new LiveSession(() => ({ canvas: null, source: null, steps: [] }));
  const { approve, reviewPending } = await import("utils/codeReview");
  const shader = "vec3 shade(vec2 p){return vec3(.321);}";
  const program = "r = 103;";
  try {
    live.enable();
    await live.loading;
    live.editSections(
      [
        {
          name: "Incoming",
          effect: { type: "custom", shader },
          cues: [{ action: "look", filters: [{ name: "Program", options: { program } }] }],
        },
      ],
      "agent",
    );
    for (const text of [shader, program]) {
      expect(() => live.section(1, "agent")).toThrow(/review code/);
      expect(live.show.queue).toEqual([]);
      expect(reviewPending()).toMatchObject({ text, origin: expect.stringContaining("Incoming") });
      approve(reviewPending()!);
    }
    expect(live.section(1, "agent")!.ids).toHaveLength(2);
  } finally {
    live.end();
  }
});

it("runs sections by hand, jumps on a bar, keeps unrelated cues and survives takeover", async () => {
  vi.useFakeTimers();
  const render = await import("utils/renderPreview");
  const worker = vi.spyOn(render, "liveRenderer").mockImplementation(() => ({
    draw: async (frame) => ({
      canvas: frame.input,
      steps: frame.steps.map((step) => ({ name: step.name, ms: 1 })),
    }),
    dispose: vi.fn(),
  }));
  let now = 0;
  const canvas = document.createElement("canvas");
  const live = new LiveSession(
    () => ({ canvas, source: canvas, steps: [] }),
    () => now,
  );
  const at = async (t: number) => {
    now = t;
    await vi.advanceTimersByTimeAsync(75);
    return live.read();
  };
  try {
    live.enable();
    await live.loading;
    const a = { name: "One", bars: 1, cues: [{ action: "look", filters: [{ name: "Invert" }] }] };
    const b = { name: "Two", cues: [{ action: "look", filters: [{ name: "Posterize" }] }] };
    live.editSections([a, b]);
    live.section("next");
    live.cue({ action: "hold", signal: "mid", value: 0.8, when: "inBars", bars: 2 });
    live.safety("takeover");
    expect((await at(1900)).setlist.current).toBeNull();
    expect(await at(2100)).toMatchObject({
      filters: ["Invert"],
      setlist: { current: "One", next: "Two", bar: 3 },
    });
    expect(await at(4200)).toMatchObject({
      filters: ["Posterize"],
      signals: { mid: { value: 0.8 } },
      setlist: { current: "Two" },
    });
    live.section("previous");
    expect((await at(6200)).setlist.current).toBe("One");
    live.section("stop");
    expect((await at(8200)).setlist.current).toBe("One");
    live.section(2);
    expect((await at(10200)).setlist.current).toBe("Two");
  } finally {
    live.end();
    worker.mockRestore();
  }
});

it("flags missing saved references when loading the device list, before any section can run", async () => {
  localStorage.setItem(
    "ditherer.live.sections",
    JSON.stringify([
      {
        name: "Lost",
        cues: [
          { action: "look", saved: "old" },
          { action: "media", media: "missing.mov" },
        ],
      },
    ]),
  );
  const live = new LiveSession(() => ({ canvas: null, steps: [], source: null }));
  try {
    live.enable();
    await live.loading;
    expect(live.listReport).toContain("Lost");
    expect(live.listReport).toContain("missing.mov");
    expect(live.listReport).toContain("Saved look unavailable");
    expect(live.show.queue).toEqual([]);
  } finally {
    live.end();
  }
});
it("keeps external sync if selected after queuing section tempos", () => {
  const queued = queueSections(initialShow(0), readSections(sections), 0, "person", 2).show;
  const input = { id: "dj", driver: "person" as const, token: 99 };
  const result = advance({ ...queued, clockInput: input, tempoFrom: "midiClock" }, 6500);
  expect(result.clockInput).toEqual(input);
  expect(result.bpm).toBe(120);
});

it("round trips portable show settings and rejects invalid or executable overrides", async () => {
  const setup = {
    bpm: 138,
    beatsPerBar: 3,
    transition: 2,
    effect: { type: "wipe" as const, angle: 30 },
  };
  const blob = await pack(Array(8).fill(null), [], [], null, setup);
  const text = await new Promise<string>((resolve) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.readAsText(blob);
  });
  const read = (s: unknown) =>
    unpack({
      size: blob.size,
      text: async () => JSON.stringify({ ...JSON.parse(text), setup: s }),
    } as Blob);
  expect(JSON.parse(text).setup).toEqual(setup);
  expect((await read(setup)).setup).toEqual(setup);
  for (const change of [
    { bpm: 0 },
    { beatsPerBar: 1.5 },
    { transition: -1 },
    { source: "audio" },
    { effect: { type: "custom", shader: "x" } },
  ])
    await expect(read({ ...setup, ...change })).rejects.toThrow();
});
