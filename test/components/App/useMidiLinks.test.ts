// @vitest-environment node
import { describe, expect, it } from "vitest";
import { followSteps, midiValue } from "components/App/useMidiLinks";
import type { ChainEntry } from "reducers/filters";
import { snapToRange } from "utils/autoViz";

const chain = (...ids: string[]) =>
  ids.map((id) => ({ id, displayName: id.startsWith("b") ? "Bloom" : "Invert" }) as ChainEntry);
const link = (occurrence: number) => ({
  control: "cc:0:1",
  filter: "Bloom",
  occurrence,
  option: "threshold",
});

describe("followSteps", () => {
  it("keeps a link on its step when equal steps move or go", () => {
    const before = chain("b1", "i1", "b2");
    expect(followSteps([link(1)], before, chain("b2", "i1", "b1"))).toEqual([link(0)]);
    expect(followSteps([link(1)], before, chain("i1", "b2"))).toEqual([link(0)]);
    expect(followSteps([link(0)], before, chain("i1", "b2"))).toEqual([]);
  });

  it("leaves links alone when the chain is replaced", () => {
    const links = [link(0)];
    expect(followSteps(links, chain("b1"), chain("b9"))).toBe(links);
    expect(followSteps(links, chain("b1"), chain("i1"))).toBe(links);
  });
});

describe("snapToRange", () => {
  it("counts steps from the minimum and never passes the maximum", () => {
    expect(snapToRange(6.2, [1, 10], 2)).toBe(7);
    expect(snapToRange(10, [1, 10], 4)).toBe(9);
    expect(snapToRange(0.31, [0, 1], 0.1)).toBe(0.3);
    expect(snapToRange(-5, [0.1, 1], 0.1)).toBe(0.1);
    expect(midiValue(1, { range: [0, 1], step: 0.3 })).toBe(0.9);
  });
});
