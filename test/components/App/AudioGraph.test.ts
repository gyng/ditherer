// @vitest-environment node
import { describe, expect, it } from "vitest";
import { placeSounds } from "components/App/AudioGraph";

const rows = new Map(["a", "b", "c", "d"].map((key, row) => [key, row * 3] as const));

describe("placeSounds", () => {
  it("puts each sound beside the settings it moves, one to a row", () => {
    const placed = placeSounds(
      ["treble", "bass", "beat"],
      [
        { metric: "treble", target: "d", weight: 1 },
        { metric: "bass", target: "a", weight: 1 },
        { metric: "bass", target: "c", weight: 1 },
        { metric: "beat", target: "b", weight: 1 },
      ],
      rows,
    );
    expect(Object.fromEntries(placed)).toEqual({ bass: 3, beat: 4, treble: 9 });
  });

  it("stacks sounds that move nothing at the top", () => {
    expect([...placeSounds(["level", "beat"], [], rows).values()]).toEqual([0, 1]);
  });
});
