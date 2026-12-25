// @vitest-environment node
import { describe, expect, it } from "vitest";
import { describeStep } from "utils/describeStep";

const step = (state: object) => JSON.stringify({ v: 2, chain: [], y: [], g: false, ...state });
const ascii = { n: "ASCII", i: "1" };
const grain = { n: "Grain", i: "2", d: "Film grain" };
const stroke = { kind: "brush", color: "#000", size: 0.1, points: [0, 0] };
const paint = (count: number, more: object = {}) => ({
  id: "p",
  kind: "paint",
  x: 0,
  y: 0,
  strokes: Array.from({ length: count }, () => stroke),
  ...more,
});

describe("the name of an undo step", () => {
  it.each([
    ["Add Film grain", { chain: [ascii] }, { chain: [ascii, grain] }],
    ["Remove ASCII", { chain: [ascii, grain] }, { chain: [grain] }],
    ["Film grain in place of ASCII", { chain: [ascii] }, { chain: [grain] }],
    ["Reorder filters", { chain: [ascii, grain] }, { chain: [grain, ascii] }],
    ["ASCII off", { chain: [ascii] }, { chain: [{ ...ascii, e: false }] }],
    ["ASCII: grid size", { chain: [ascii] }, { chain: [{ ...ascii, o: { gridSize: 4 } }] }],
    ["Brush stroke", { y: [] }, { y: [paint(1)] }],
    ["Brush stroke", { y: [paint(1)] }, { y: [paint(2)] }],
    ["Add Paint 2", { y: [paint(1)] }, { y: [paint(1), paint(1, { id: "q", x: 0.02 })] }],
    ["Move Paint 1", { y: [paint(1)] }, { y: [paint(1, { x: 0.2 })] }],
    ["Hide Paint 1", { y: [paint(1)] }, { y: [paint(1, { hidden: true })] }],
    ["Remove Paint 1", { y: [paint(1)] }, { y: [] }],
    ["Grayscale on", {}, { g: true }],
    ["Crop or resize", { picture: "a" }, { picture: "b" }],
  ])("%s", (label, before, after) => {
    expect(describeStep(step(before), step(after))).toBe(label);
  });

  it("calls the first one the start", () => {
    expect(describeStep(null, step({}))).toBe("Start");
  });
});
