// @vitest-environment node
import { describe, expect, it } from "vitest";
import { filterIndex, withoutOff } from "@gyng/ditherer-filters";
import { serializeStateJson } from "context/serializeState";
import { encodeShareState, decodeShareState } from "utils/shareState";
import { lanesOf } from "reducers/branches";
import reducer, { initialState } from "reducers/filters";

type State = typeof initialState;
const run = (state: State, ...actions: unknown[]) =>
  actions.reduce<State>((current, action) => reducer(current, action as never), state);
const idOf = (state: State, name: string) =>
  state.chain.find(({ displayName }) => displayName === name)?.id;
const add = (state: State, name: string, start: { beside?: string; behind?: string } = {}) =>
  run(state, {
    type: "CHAIN_ADD",
    displayName: name,
    filter: filterIndex.Invert,
    start: Object.fromEntries(Object.entries(start).map(([key, at]) => [key, idOf(state, at)])),
  });
/** Those of a branch are in brackets, with how many run beside it. */
const shape = (state: State) =>
  state.chain
    .map(({ displayName, branch }) =>
      branch ? `[${displayName} ${branch.beside ?? 0}]` : displayName,
    )
    .join(" ");
const place = (state: State, name: string) =>
  state.chain.findIndex(({ displayName }) => displayName === name);
const move = (state: State, name: string, toIndex: number) =>
  run(state, { type: "CHAIN_REORDER", fromIndex: place(state, name), toIndex });

const line = () =>
  ["B", "C"].reduce((state, name) => add(state, name), {
    ...run(initialState, { type: "SELECT_FILTER", name: "A", filter: filterIndex.Invert }),
  });
/** A, then B with X and Y beside it, then C. */
const branched = () => add(add(line(), "X", { beside: "B" }), "Y", { behind: "X" });

describe("branches of a chain", () => {
  it("starts beside a filter and goes on behind its own", () => {
    const state = branched();
    expect(shape(state)).toBe("A B [X 1] [Y 1] C");
    expect(state.selected.displayName).toBe("Y");
    expect(state.chain[2].branch?.id).toBe(state.chain[3].branch?.id);
  });

  it("takes in what is dropped inside, and lets go of what is moved away", () => {
    expect(shape(move(branched(), "C", 3))).toBe("A B [X 1] [C 1] [Y 1]");
    expect(shape(move(branched(), "X", 0))).toBe("X A B [Y 1] C");
    expect(shape(move(branched(), "Y", 4))).toBe("A B [X 1] C Y");
  });

  it("keeps up when what runs beside it goes or grows", () => {
    const state = branched();
    expect(shape(run(state, { type: "CHAIN_REMOVE", id: idOf(state, "B") }))).toBe(
      "A [X 0] [Y 0] C",
    );
    expect(shape(move(state, "A", 1))).toBe("B A [X 2] [Y 2] C");
    expect(shape(add(state, "D", { behind: "B" }))).toBe("A B D [X 2] [Y 2] C");
  });

  it("puts one on the main line behind a branch", () => {
    const state = branched();
    const next = run(state, {
      type: "CHAIN_ADD",
      displayName: "D",
      filter: filterIndex.Invert,
      start: { behind: idOf(state, "Y"), branch: null },
    });
    expect(shape(next)).toBe("A B [X 1] [Y 1] D C");
  });

  it("stays a branch when its only filter is moved", () => {
    const state = add(line(), "X", { beside: "B" });
    expect(shape(state)).toBe("A B [X 1] C");
    expect(shape(move(state, "X", 3))).toBe("A B C [X 2]");
    expect(shape(move(state, "X", 0))).toBe("[X 0] A B C");
  });

  it("starts where it did when another branch goes into the chain", () => {
    const state = add(add(line(), "X", { beside: "B" }), "Z", { beside: "B" });
    const id = idOf(state, "Z");
    expect(shape(run(state, { type: "CHAIN_SET_BRANCH", id, change: null }))).toBe("A B Z [X 2] C");
  });

  it("is changed as a whole, and can become part of the chain", () => {
    const state = branched();
    const id = idOf(state, "Y");
    const blended = run(state, { type: "CHAIN_SET_BRANCH", id, change: { blend: "screen" } });
    expect(blended.chain.map(({ branch }) => branch?.blend)).toEqual([
      undefined,
      undefined,
      "screen",
      "screen",
      undefined,
    ]);
    expect(shape(run(blended, { type: "CHAIN_SET_BRANCH", id, change: null }))).toBe("A B X Y C");
  });

  it("keeps branch steps and their own settings through a compressed link", () => {
    const state = branched();
    const settings = {
      resolution: 0.5,
      mix: {
        strength: 0.7,
        mask: {
          by: "color" as const,
          at: 0.2,
          soft: 0.1,
          color: [255, 0, 0] as [number, number, number],
        },
      },
      keys: {
        "@strength": [
          { t: 0, v: 0 },
          { t: 2, v: 1 },
        ],
      },
    };
    state.chain[3] = { ...state.chain[3], ...settings };
    const hash = encodeShareState(serializeStateJson(state));
    const stored = JSON.parse(decodeShareState(hash));
    const loaded = run(initialState, { type: "LOAD_STATE", data: stored });
    expect(loaded.chain.map(({ branch }) => branch)).toEqual(
      state.chain.map(({ branch }) => branch),
    );
    expect(loaded.chain[2].branch?.mix).toEqual({ strength: 0.5 });
    expect(loaded.chain[3]).toMatchObject(settings);
  });

  it("ignores filters that are off beside it", () => {
    const state = add(line(), "X", { beside: "B" });
    const on = withoutOff(state.chain, ({ displayName }) => displayName !== "B");
    expect(on.map(({ displayName, branch }) => [displayName, branch?.back])).toEqual([
      ["A", undefined],
      ["X", 0],
      ["C", undefined],
    ]);
  });

  it("keeps the branches of areas apart, even with one id", () => {
    const [first, second] = [
      { id: "look", from: "source" },
      { id: "look", beside: 1 },
    ];
    const entry = (i: string, b?: unknown, a?: string) => ({ i, n: "Invert", b, a });
    const loaded = run(initialState, {
      type: "LOAD_STATE",
      data: {
        v: 2,
        chain: [entry("1"), entry("2", first), entry("3", undefined, "a"), entry("4", second, "a")],
        y: [{ id: "a", kind: "area", x: 0, y: 0, strokes: [] }],
      },
    });
    expect(loaded.chain.map(({ branch }) => branch)).toEqual([undefined, first, undefined, second]);
  });

  it("draws branches that run at the same time apart", () => {
    const state = add(branched(), "Z", { beside: "B" });
    expect(shape(state)).toBe("A B [Z 1] [X 1] [Y 1] C");
    expect(
      lanesOf(state.chain).map(({ start, first, last, lane }) => [start, first, last, lane]),
    ).toEqual([
      [1, 2, 2, 1],
      [1, 3, 4, 2],
    ]);
  });

  describe("pasting", () => {
    const paste = (state: State, entries: State["chain"], behind: string, at?: string) =>
      run(state, {
        type: "CHAIN_PASTE",
        entries,
        behind: idOf(state, behind),
        ...(at && { place: at }),
      });
    const only = (state: State, ...names: string[]) =>
      state.chain.filter(({ displayName }) => names.includes(displayName));

    it("puts one on the line of the filter before it, or behind its branch", () => {
      const state = branched();
      const copied = [{ ...only(state, "A")[0], displayName: "P" }];
      expect(shape(paste(state, copied, "X"))).toBe("A B [X 1] [P 1] [Y 1] C");
      expect(shape(paste(state, copied, "Y", "main"))).toBe("A B [X 1] [Y 1] P C");
      const pasted = paste(state, copied, "A");
      expect(shape(pasted)).toBe("A P B [X 1] [Y 1] C");
      expect(pasted.selected.displayName).toBe("P");
      expect(new Set(pasted.chain.map(({ id }) => id)).size).toBe(6);
    });

    it("starts another branch from a copied one", () => {
      const state = branched();
      const beside = paste(state, only(state, "X", "Y"), "C", "branch");
      expect(shape(beside)).toBe("A B [X 1] [Y 1] C [X 1] [Y 1]");
      expect(beside.chain[5].branch!.id).not.toBe(beside.chain[2].branch!.id);
      // On a branch, it runs beside the same filters as that one.
      const twice = paste(state, only(state, "X", "Y"), "X", "branch");
      expect(shape(twice)).toBe("A B [X 1] [Y 1] [X 1] [Y 1] C");
      expect(lanesOf(twice.chain).map(({ lane }) => lane)).toEqual([1, 2]);
    });

    it("takes the place of an empty chain, and nothing when it does not fit", () => {
      const state = branched();
      const empty = run(state, { type: "SELECT_FILTER", name: "None", filter: filterIndex.None });
      expect(shape(paste(empty, state.chain, "None"))).toBe("A B [X 1] [Y 1] C");
      const full = [...Array(3)].reduce<State>((now) => paste(now, state.chain, "A"), state);
      expect(full.chain).toHaveLength(15);
      expect(paste(full, state.chain, "A")).toBe(full);
    });

    it("gives another filter of the kind its settings, strength and keyframes", () => {
      const state = line();
      const from = {
        ...state.chain[0],
        displayName: "B",
        mix: { strength: 0.4 },
        filter: { ...state.chain[0].filter, options: { invertR: false } },
      };
      const next = run(state, { type: "CHAIN_PASTE_SETTINGS", id: idOf(state, "B"), from });
      expect(next.chain[1]).toMatchObject({ id: idOf(state, "B"), mix: { strength: 0.4 } });
      expect(next.chain[1].filter.options).toEqual({ invertR: false });
      const other = run(state, { type: "CHAIN_PASTE_SETTINGS", id: idOf(state, "C"), from });
      expect(other.chain[2]).toBe(state.chain[2]);
    });
  });
});

it("keeps a branch contiguous when a file repeats its id after a gap", () => {
  const chain = [
    { n: "Invert", b: { id: "x" } },
    { n: "Invert" },
    { n: "Invert", b: "x" },
    { n: "Invert", b: "x" },
  ];
  const loaded = run(initialState, { type: "LOAD_STATE", data: { v: 2, chain } });
  expect(loaded.chain.map((entry) => entry.branch?.id)).toEqual([
    "x",
    undefined,
    undefined,
    undefined,
  ]);
});
