// @vitest-environment node
import { describe, expect, it } from "vitest";
import { filterIndex } from "@gyng/ditherer-filters";
import { serializeStateJson } from "context/serializeState";
import reducer, { initialState } from "reducers/filters";
import type { AreaLayer } from "utils/layers";

const areaLayer = (id: string): AreaLayer => ({
  id,
  kind: "area",
  x: 0,
  y: 0,
  strokes: [{ kind: "brush", color: "#808080", size: 0.1, points: [0.5, 0.5] }],
});
type State = typeof initialState;
const run = (state: State, ...actions: unknown[]) =>
  actions.reduce<State>((current, action) => reducer(current, action as never), state);
const names = (state: State) =>
  state.chain.map(({ displayName, area }) => (area ? `${area}:${displayName}` : displayName));
const add = (name: string) => ({
  type: "CHAIN_ADD",
  displayName: name,
  filter: filterIndex.Invert,
});
const paint = (layers: AreaLayer[], id: string, draft = false) => ({
  type: "SET_LAYERS",
  layers,
  draft,
  area: { id, displayName: "First", filter: filterIndex.Invert },
});
const [a, b] = [areaLayer("a"), areaLayer("b")];
/** The picture has one filter, and two areas have First. The last is being edited. */
const twoAreas = () =>
  run(
    initialState,
    { type: "SELECT_FILTER", name: "Base", filter: filterIndex.Invert },
    paint([a], "a"),
    paint([a, b], "b"),
  );

describe("filters of areas", () => {
  it("keeps those of an area together, and adds to the one that is edited", () => {
    const state = run(twoAreas(), add("B2"), { type: "CHAIN_SET_ACTIVE", index: 0 }, add("Base2"));
    expect(names(state)).toEqual(["Base", "Base2", "a:First", "b:First", "b:B2"]);
    expect(state.selected.displayName).toBe("Base2");
    const moved = run(state, { type: "CHAIN_REORDER", fromIndex: 1, toIndex: 2 });
    expect(names(moved)).toEqual(names(state));
  });

  it("follows the order of the layers, and lets the filters go with their area", () => {
    const swapped = run(twoAreas(), { type: "SET_LAYERS", layers: [b, a] });
    expect(names(swapped)).toEqual(["Base", "b:First", "a:First"]);
    expect(swapped.chain[swapped.activeIndex].area).toBe("b");
    const removed = run(swapped, { type: "SET_LAYERS", layers: [a] });
    expect(names(removed)).toEqual(["Base", "a:First"]);
    expect(removed.selected.displayName).toBe("Base");
  });

  it("replaces only the filters of the area that is edited", () => {
    const state = run(twoAreas(), add("B2"), {
      type: "SELECT_FILTER",
      name: "New",
      filter: filterIndex.Invert,
    });
    expect(names(state)).toEqual(["Base", "a:First", "b:New"]);
    const id = state.chain[state.activeIndex].id;
    // The last one of a group stays, as for a chain.
    expect(run(state, { type: "CHAIN_REMOVE", id })).toBe(state);
  });

  it("keeps the filter of an area that is being drawn, and undoes it with the draft", () => {
    const drawing = run(initialState, paint([a], "a", true));
    expect(names(drawing)).toEqual(names(initialState));
    const draft = drawing.areaDraft;
    const drawn = run(drawing, paint([a], "a", true), paint([a], "a"));
    expect(drawn.chain[1]).toBe(draft);
    expect(run(drawing, { type: "SET_LAYERS", layers: [] }).areaDraft).toBeNull();
  });

  it("saves every area in a project, and one group in a look", () => {
    const state = twoAreas();
    const load = (from: State, json: string) =>
      run(from, { type: "LOAD_STATE", data: JSON.parse(json) });

    const project = load(initialState, serializeStateJson(state, false, false, true));
    expect(names(project)).toEqual(["Base", "a:First", "b:First"]);
    expect(project.layers).toEqual([a, b]);

    const look = serializeStateJson(state, false, false, false, "b");
    expect(JSON.parse(look)).not.toHaveProperty("y");
    expect(names(load(state, look))).toHaveLength(3);
    const elsewhere = load(run(state, { type: "CHAIN_SET_ACTIVE", index: 0 }), look);
    expect(names(elsewhere).slice(1)).toEqual(["a:First", "b:First"]);
    expect(names(elsewhere)[0]).toBe("First");
  });

  it("survives a project whose areas and filters do not match", () => {
    const loaded = run(initialState, {
      type: "LOAD_STATE",
      data: {
        v: 2,
        chain: [
          { n: "Invert", a: "gone" },
          { n: "Invert", a: "a" },
        ],
        y: [a, b],
      },
    });
    expect(names(loaded)).toEqual(["None", "a:Invert"]);
    expect(loaded.layers).toEqual([a]);
  });

  it("keeps the list of filters when another is only chosen", () => {
    const state = twoAreas();
    expect(run(state, { type: "CHAIN_SET_ACTIVE", index: 0 }).chain).toBe(state.chain);
  });

  it("leaves what is for the whole picture alone when an area gets a look", () => {
    const gray = run(twoAreas(), { type: "SET_GRAYSCALE", value: true });
    expect(gray.convertGrayscale).toBe(true);
    const data = JSON.parse(serializeStateJson(initialState));
    expect(run(gray, { type: "LOAD_STATE", data }).convertGrayscale).toBe(true);
    const picture = run(gray, { type: "CHAIN_SET_ACTIVE", index: 0 });
    expect(run(picture, { type: "LOAD_STATE", data }).convertGrayscale).toBe(false);
  });
});

it("a project without layers is not taken for a look", () => {
  const project = JSON.parse(serializeStateJson(initialState, false, false, true));
  const state = run(twoAreas(), { type: "LOAD_STATE", data: { ...project, g: true } });
  expect(names(state)).toEqual(names(initialState));
  expect(state.convertGrayscale).toBe(true);
});
