// @vitest-environment node
import { expect, it } from "vitest";
import { archivedFilters, filterList } from "@gyng/ditherer-filters";
import filterReducer, { initialState } from "reducers/filters";
import { serializeStateJson } from "context/serializeState";
import { isSameProject, keptFilter, savedStepName } from "utils/filterIds";
import { CHAIN_PRESETS, findPreset } from "components/ChainList/presets";
import { readPad } from "@src/live/looks";
import { findFilter } from "@src/webmcp/chain";
import type { SerializedFilterState } from "context/shareStateTypes";

const load = (data: unknown) =>
  filterReducer(initialState, { type: "LOAD_STATE", data: data as SerializedFilterState }).chain;
const names = (chain: ReturnType<typeof load>) =>
  chain.map(({ displayName, filter }) => [displayName, filter.name]);

const LEGACY = ["Risograph (legacy)", "Risograph"];
const CURRENT = ["Risograph", "Risograph (multi-layer)"];

it("opens looks saved before the two Risographs were renamed with the same filters", () => {
  const chain = load({
    v: 2,
    chain: [
      { n: "Risograph", i: "a" },
      { n: "Risograph (multi-layer)", i: "b" },
      { n: "Risograph", d: "My print", i: "c" },
    ],
  });
  expect(names(chain)).toEqual([LEGACY, CURRENT, ["My print", "Risograph"]]);
});

it("keeps both apart through a round trip", () => {
  const added = [...filterList, ...archivedFilters]
    .filter((entry) => [LEGACY[0], CURRENT[0]].includes(entry.displayName))
    .reduce(
      (state, { displayName, filter }) =>
        filterReducer(state, { type: "CHAIN_ADD", displayName, filter }),
      initialState,
    );
  const before = names(added.chain);
  expect(before).toEqual(expect.arrayContaining([LEGACY, CURRENT]));
  expect(names(load(JSON.parse(serializeStateJson(added))))).toEqual(before);
});

it("finds the current one for an agent that uses its old name", () => {
  expect(findFilter(filterList, "risograph (multi-layer)").displayName).toBe("Risograph");
});

it("gives every filter and look an id of its own", () => {
  for (const list of [[...filterList, ...archivedFilters], CHAIN_PRESETS]) {
    const ids = list.map(({ id }) => id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
  }
});

it("saves the id, which counts for more than the names beside it", () => {
  const { displayName, filter } = keptFilter("risograph")!;
  const state = filterReducer(initialState, { type: "CHAIN_ADD", displayName, filter });
  const saved = JSON.parse(serializeStateJson(state));
  const step = saved.chain.at(-1);
  expect(step).toMatchObject({ f: "risograph" });
  expect(step).not.toHaveProperty("d");
  expect(names(load({ v: 2, chain: [{ ...step, d: "A former name" }] }))).toEqual([CURRENT]);
});

it("finds what was kept by a former name", () => {
  expect(keptFilter("Risograph")?.id).toBe("risograph-legacy");
  expect(keptFilter("Risograph (multi-layer)")?.id).toBe("risograph");
  expect(keptFilter("Bloom")?.id).toBe("bloom");
  expect(keptFilter("Gone")).toBeUndefined();
});

it("keeps ids on a pad that was set with names", () => {
  const [look] = CHAIN_PRESETS;
  expect(readPad({ action: "look", preset: look.name })).toMatchObject({ preset: look.id });
  expect(readPad({ action: "look", filters: [{ name: "Bloom" }] })).toMatchObject({
    filters: [{ name: "bloom" }],
  });
  expect(findPreset(look.id)).toBe(look);
});

it("finds an old label again, and keeps a title of its own", () => {
  const multi = { n: "Risograph (multi-layer)", d: "Risograph (multi-layer)" };
  expect(savedStepName(multi)).toBe("Risograph");
  const { displayName, filter } = keptFilter("ordered-gameboy")!;
  expect(savedStepName({ n: filter.name, d: "Ordered (Gameboy)" })).toBe(displayName);
  expect(savedStepName({ n: "Bloom", d: "Risograph (multi-layer)" })).toBe(
    "Risograph (multi-layer)",
  );
});

it("does not count new ids in old work as a change", () => {
  const old = JSON.stringify({
    v: 2,
    chain: [
      { n: "Bloom", i: "a" },
      { n: "Ordered", d: "Mine" },
    ],
  });
  const now = JSON.stringify({
    v: 2,
    chain: [
      { n: "Bloom", f: "bloom", i: "a" },
      { n: "Ordered", d: "Mine" },
    ],
  });
  expect(isSameProject(old, now)).toBe(true);
  // A damaged step is skipped when the project opens.
  expect(isSameProject('{"chain":[null,{"n":"Bloom"}]}', '{"chain":[{"n":"Bloom"}]}')).toBe(false);
  expect(isSameProject(old, now.replace('"i":"a"', '"i":"b"'))).toBe(false);
});
