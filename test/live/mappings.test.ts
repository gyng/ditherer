import { it, expect, afterEach } from "vitest";
import { LiveSession } from "@src/live/session";
import { createTools, type WebMCPBindings } from "@src/webmcp/tools";
import {
  getActiveAudioVizSnapshot,
  getGlobalAudioVizModulation,
  setGlobalAudioVizModulation,
} from "utils/audioVizBridge";
import { restoreAudioVizFromShareState, serializeStateJson } from "context/serializeState";
import reducer, { initialState } from "reducers/filters";
import { editorLook } from "@src/live/looks";
import { changeMapping, editMix, listMappings } from "@src/live/mappings";
import fixture from "./mixer-7889ce2.json";

afterEach(() => {
  setGlobalAudioVizModulation("chain", null);
  setGlobalAudioVizModulation("screensaver", null);
});

// Serialized with 7889ce2's unchanged serializer in share and undo formats.
// Looks, project files and autosave all carry the same serialized chain.
it.each([0, 1])("loads and round trips a Mixer chain, format %i", (i) => {
  const data = fixture[i];
  restoreAudioVizFromShareState(data);
  const state = reducer(initialState, { type: "LOAD_STATE", data });
  const before = editorLook(state.chain);
  expect(listMappings(before).connections).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ scope: "filter", signal: "level", weight: 0.3 }),
      expect.objectContaining({
        scope: "chain",
        signal: "bass",
        weight: -0.5,
        muted: true,
        normalized: true,
      }),
    ]),
  );
  if (i === 0)
    expect(getGlobalAudioVizModulation("screensaver")?.connections[0].metric).toBe("beat");
  const after = changeMapping(before, {
    action: "mapping",
    operation: "remove",
    signal: "bass",
    option: "temporalBleed",
    index: 0,
  });
  expect(listMappings(after).connections).toHaveLength(1);
  expect(JSON.parse(serializeStateJson(state, false, i === 1))).toMatchObject(data);
});

it("clearing one filter in the show preserves its chain mix and the editor copy", () => {
  const data = fixture[0];
  restoreAudioVizFromShareState(data);
  const state = reducer(initialState, { type: "LOAD_STATE", data });
  const original = editorLook(state.chain);
  const entry = original.steps[0].id;
  const changed = editMix(original, {
    action: "mix",
    entry,
    changes: { normalizedMetrics: ["level"] },
  });
  expect(listMappings(changed).connections).toContainEqual(
    expect.objectContaining({ scope: "filter", signal: "level", normalized: true }),
  );
  const cleared = editMix(changed, {
    action: "mix",
    entry,
    changes: { connections: [], normalizedMetrics: [] },
  });
  expect(listMappings(cleared).connections).toEqual([
    expect.objectContaining({ scope: "chain", signal: "bass" }),
  ]);
  expect(JSON.parse(serializeStateJson(state))).toMatchObject(data);
});

it("a silent manual signal drives the editor and releases without starting a show", () => {
  const session = new LiveSession(() => ({ canvas: null, source: null, steps: null }));
  const off = session.connect();
  try {
    session.cue({ action: "hold", signal: "bass", value: 0.7 });
    expect(getActiveAudioVizSnapshot().rawMetrics.bass).toBe(0.7);
    expect(session.active()).toBe(false);
    session.cue({ action: "release", signal: "bass" });
    expect(getActiveAudioVizSnapshot().enabled).toBe(false);
    session.cue({ action: "tempo", bpm: 132 });
    expect(getActiveAudioVizSnapshot().detectedBpm).toBe(132);
    session.cue({ action: "auto" });
    expect(getActiveAudioVizSnapshot().enabled).toBe(false);
    expect(session.active()).toBe(false);
  } finally {
    off();
  }
});

it("lists and edits mappings in a project, isolating timed show edits and respecting takeover", async () => {
  const live = new LiveSession(() => ({
    canvas: null,
    source: null,
    steps: null,
    chain: initialState.chain,
  }));
  const tools = createTools({ live, getState: () => initialState } as WebMCPBindings);
  const run = (args: object, tool = "liveCue") =>
    tools.find((t) => t.name === "ditherer." + tool)!.execute(args);
  const add = {
    action: "mapping",
    operation: "add",
    index: 0,
    option: "temporalBleed",
    signal: "bass",
    project: true,
  };
  try {
    for (const bad of [
      { weight: 2.01 },
      { index: 4 },
      { option: "__proto__" },
      { when: "nextBar" },
      { signal: "invalid" },
      { muted: "yes" },
    ])
      expect(await run({ ...add, ...bad })).toHaveProperty("error");
    expect(await run(add)).toMatchObject({ status: "done" });
    expect(
      await run({ ...add, operation: "change", weight: -0.75, normalized: true }),
    ).toMatchObject({ status: "done" });
    expect(await run({ mappings: true }, "liveState")).toMatchObject({
      mappings: { connections: [{ weight: -0.75, normalized: true }] },
    });
    expect(live.active()).toBe(false);
    expect(
      await run({ ...add, project: false, operation: "remove", when: "nextBeat" }),
    ).toMatchObject({ status: "pending" });
    expect(await run(add)).toHaveProperty("error");
    live.safety("takeover");
    expect(await run({ ...add, project: false })).toHaveProperty("error");
    expect(getGlobalAudioVizModulation("chain")?.connections[0].weight).toBe(-0.75);
    live.end();
    live.allow();
    expect(await run({ ...add, operation: "remove" })).toMatchObject({ status: "done" });
    expect(getGlobalAudioVizModulation("chain")?.connections ?? []).toEqual([]);
  } finally {
    live.end();
  }
});
