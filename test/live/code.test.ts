import { expect, it } from "vitest";
import reducer, { initialState } from "reducers/filters";
import { decodeShareState, encodeShareState } from "utils/shareState";
import { cueLook } from "@src/live/looks";
import { unpack } from "@src/live/sets";
import { readSteps } from "@src/webmcp/chain";
import { filterList } from "@gyng/ditherer-filters";

const program = "r = 17;";
const state = {
  v: 2,
  chain: [{ n: "Program", o: { program, approved: true, _trusted: true }, e: true }],
};
const content = { action: "look", filters: [{ name: "Program", options: { program } }] };
const restored = (data: unknown) =>
  reducer(initialState, { type: "LOAD_STATE", data: data as never }).chain[0];
it.each([
  ["link", JSON.parse(decodeShareState(encodeShareState(JSON.stringify(state))))],
  ["project", { ...state, y: [] }],
  ["saved look", state],
  ["legacy link", { selected: { filter: { name: "Program", options: { program } } } }],
])("opens %s with code readable but off, even after a toggle", (_, data) => {
  const entry = restored(data);
  expect(entry.filter.options?.program).toBe(program);
  expect(entry.enabled).toBe(false);
  expect(
    reducer({ ...initialState, chain: [entry] }, { type: "CHAIN_TOGGLE", id: entry.id }).chain[0]
      .enabled,
  ).toBe(false);
});
it("never compiles unapproved text in a set or agent chain, even with forged options", async () => {
  const set = { version: 1, media: [], pads: [content, ...Array(7).fill(null)] };
  const { pads } = await unpack({ size: 1, text: async () => JSON.stringify(set) } as Blob);
  const steps = [...cueLook(pads[0] as typeof content).steps, ...readSteps(filterList, content)];
  for (const { filter } of steps) {
    const input = document.createElement("canvas");
    input.width = input.height = 1;
    expect(filter.func(input, { ...filter.options, _trusted: true, approved: true })).toBe(input);
  }
});

it("requires a person for each agent source and never applies a rejected passage", async () => {
  const { LiveSession } = await import("@src/live/session");
  const { approve, reviewPending } = await import("utils/codeReview");
  const { createTools } = await import("@src/webmcp/tools");
  const live = new LiveSession(() => ({ canvas: null, source: null, steps: [] }));
  const tools = createTools({ live } as never);
  const call = (name: string, args: unknown) =>
    tools.find((t) => t.name === "ditherer." + name)!.execute(args);
  try {
    for (const [name, option, text] of [
      ["Program", "program", "g = 58;"],
      ["Custom shader", "shader", "vec3 shade(vec2 p){return src(p);}"],
    ]) {
      const look = {
        action: "look",
        filters: [{ name, options: { [option]: text } }],
        when: "nextBar",
      };
      expect(
        await call("livePassage", { key: option, cues: [{ action: "tempo", bpm: 80 }, look] }),
      ).toHaveProperty("error");
      expect(live.show.bpm).toBe(120);
      expect(live.show.queue).toHaveLength(0);
      expect(reviewPending()).toMatchObject({ kind: name, text, origin: "agent" });
      approve(reviewPending()!);
      expect(await call("liveCue", look)).toMatchObject({ status: "pending" });
      expect(
        await call("liveCue", { ...look, filters: [{ name, options: { [option]: text + " " } }] }),
      ).toHaveProperty("error");
      live.safety("takeover");
      expect(reviewPending()).toBeNull();
      live.end();
      live.allow();
    }
  } finally {
    live.end();
  }
});
it("restores a transition as readable text and never renders it before personal review", async () => {
  const { TransitionRenderer, reviewEffect } = await import("@src/live/transitions");
  const { approve, reviewPending, dismissReview } = await import("utils/codeReview");
  const shader = "vec3 shade(vec2 p){return src(p) * 0.31;}";
  const effect = { type: "custom" as const, shader };
  const set = {
    version: 1,
    media: [],
    pads: [{ action: "look", preset: "Amber Terminal", effect }, ...Array(7).fill(null)],
  };
  const { pads } = await unpack({ size: 1, text: async () => JSON.stringify(set) } as Blob);
  const renderer = new TransitionRenderer();
  const a = document.createElement("canvas"),
    b = document.createElement("canvas");
  try {
    expect(() => reviewEffect(pads[0]?.effect, "pad 1")).toThrow(/review/);
    expect(reviewPending()).toMatchObject({ origin: "pad 1", text: shader });
    await expect(renderer.render(a, b, 0.5, effect)).rejects.toThrow(/review/i);
    expect(await renderer.render(a, b, 0, effect)).toBe(a);
    expect(await renderer.render(a, b, 1, effect)).toBe(b);
    approve(reviewPending()!);
    expect(() => reviewEffect(effect)).not.toThrow();
    expect(() => reviewEffect({ ...effect, shader: shader + " " })).toThrow(/review/);
  } finally {
    dismissReview();
    renderer.dispose();
  }
});
