import { it, expect } from "vitest";
import { setMacro, getAudioVizSnapshot, getSignalSnapshot } from "utils/audioVizBridge";
import { applyAudioModulationToOptions } from "utils/autoViz";
it("moves two settings in opposite directions without opening audio", () => {
  const before = getAudioVizSnapshot("chain");
  setMacro("macro1", 0.5);
  try {
    const range = { type: "RANGE", range: [0, 100], step: 1 };
    const result = applyAudioModulationToOptions(
      { x: 0, y: 100 },
      { x: range, y: range },
      {
        connections: [
          { target: "x", metric: "macro1", weight: 1 },
          { target: "y", metric: "macro1", weight: -1 },
        ],
      },
      getSignalSnapshot("chain"),
    );
    expect(result).toEqual({ x: 50, y: 50 });
    expect(getAudioVizSnapshot("chain")).toBe(before);
  } finally {
    setMacro("macro1", 0);
  }
});
