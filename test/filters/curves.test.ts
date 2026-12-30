// @vitest-environment node
import { expect, it } from "vitest";
import { serializeStateJson } from "context/serializeState";
import { decodeShareState, encodeShareState } from "utils/shareState";
import reducer, { initialState } from "reducers/filters";

it.each([
  ["[[0,1],[255,255]]", [1, 2, 128, 255]],
  ["[[0,0],[1,0],[255,255]]", [0, 0, 128, 255]],
  ["[[0,1],[0.5,0.25],[1,0]]", [255, 254, 64, 0]],
] as const)("keeps the tone mapping of %s through a shared link", (points, expected) => {
  const state = reducer(initialState, {
    type: "LOAD_STATE",
    data: { v: 2, l: true, w: true, g: false, chain: [{ n: "Curves", o: { points } }] },
  });
  const hash = encodeShareState(serializeStateJson(state));
  const loaded = reducer(initialState, {
    type: "LOAD_STATE",
    data: JSON.parse(decodeShareState(hash)),
  });
  const { filter } = loaded.chain[0];
  expect(filter.options?.points).toBe(points);
  const op = filter.colorOperation?.(filter.options!);
  if (op?.kind !== "curve") throw Error("Missing curve");
  expect([0, 1, 128, 255].map((x) => op.lut[4 * x])).toEqual(expected);
});
