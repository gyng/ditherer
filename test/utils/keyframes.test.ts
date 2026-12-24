// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { FilterDefinition } from "@gyng/ditherer-filters";
import {
  keyTimes,
  mixAt,
  moveKeys,
  optionsAt,
  setKey,
  STRENGTH,
  validKeyframes,
  valueAt,
  withKeys,
} from "utils/keyframes";

const filter = {
  name: "Levels",
  func: () => null,
  optionTypes: { levels: { type: "RANGE", range: [2, 16], step: 1, default: 4 } },
  options: { levels: 4, name: "kept" },
} as unknown as FilterDefinition;

describe("valueAt", () => {
  const keys = [
    { t: 1, v: 2 },
    { t: 3, v: 6 },
  ];
  it("moves evenly between keys and holds outside them", () => {
    expect([0, 1, 2, 3, 9].map((time) => valueAt(keys, time))).toEqual([2, 2, 4, 6, 6]);
  });
  it("keeps to the steps a setting takes", () => {
    expect(valueAt(keys, 1.6, 1)).toBe(3);
  });
});

it("replaces a key at the same place, and keeps the rest in order", () => {
  const keys = setKey(setKey(setKey([], 3, 1), 1, 2), 3.001, 5);
  expect(keys).toEqual([
    { t: 1, v: 2 },
    { t: 3.001, v: 5 },
  ]);
});

it("moves and removes what several settings have at one time", () => {
  const all = {
    a: [{ t: 1, v: 1 }],
    b: [
      { t: 1, v: 2 },
      { t: 2, v: 3 },
    ],
  };
  expect(keyTimes(all)).toEqual([1, 2]);
  expect(keyTimes(moveKeys(all, 1, 4)!)).toEqual([2, 4]);
  expect(moveKeys(all, 1, null)).toEqual({ b: [{ t: 2, v: 3 }] });
  expect(withKeys({ a: all.a }, "a", [])).toBeNull();
});

it("changes settings and strength with the video, and leaves a still image alone", () => {
  const entry = {
    filter,
    keys: {
      levels: [
        { t: 0, v: 2 },
        { t: 2, v: 10 },
      ],
      [STRENGTH]: [
        { t: 0, v: 0 },
        { t: 2, v: 1 },
      ],
    },
  };
  expect(optionsAt(entry, 1)).toEqual({ levels: 6, name: "kept" });
  expect(mixAt(entry, 1)).toEqual({ strength: 0.5 });
  expect(optionsAt(entry, null)).toBe(filter.options);
  expect(mixAt(entry, null)).toBeUndefined();
});

it("reads only keyframes that fit the filter", () => {
  expect(
    validKeyframes(
      { levels: [{ t: 2, v: 5 }, { t: -1, v: 5 }, { t: 1, v: 3 }, null], gone: [{ t: 0, v: 1 }] },
      filter,
    ),
  ).toEqual({
    levels: [
      { t: 1, v: 3 },
      { t: 2, v: 5 },
    ],
  });
  expect(validKeyframes({ levels: "soon" }, filter)).toBeNull();
  // Time is multiplied by a speed, so changing one would move the past.
  const rain = {
    optionTypes: { speed: { range: [0, 3], rate: true } },
  } as unknown as FilterDefinition;
  expect(validKeyframes({ speed: [{ t: 0, v: 1 }] }, rain)).toBeNull();
});
