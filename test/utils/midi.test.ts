// @vitest-environment node
import { describe, expect, it } from "vitest";
import { midiValue } from "components/App/useMidiLinks";
import { parseMidiControl } from "utils/midi";

describe("parseMidiControl", () => {
  it("reads knobs and pitch-bend faders per channel, from 0 to 1", () => {
    expect(parseMidiControl([0xb0, 21, 0])).toEqual({ control: "cc:1:21", amount: 0 });
    expect(parseMidiControl([0xbf, 21, 127])).toEqual({ control: "cc:16:21", amount: 1 });
    expect(parseMidiControl([0xe2, 127, 127])).toEqual({ control: "bend:3", amount: 1 });
  });

  it("ignores notes, clock, channel commands and empty messages", () => {
    for (const data of [[0x90, 60, 127], [0xf8], [0xb0, 123, 0], [], null]) {
      expect(parseMidiControl(data)).toBeNull();
    }
  });
});

describe("midiValue", () => {
  it("covers the whole range and lands on steps", () => {
    const option = { range: [-1, 1], step: 0.1 };
    expect(midiValue(0, option)).toBe(-1);
    expect(midiValue(0.65, option)).toBe(0.3);
    expect(midiValue(1, option)).toBe(1);
    // The last step can fall short of the end, as 0, 3, 6, 9 does here.
    expect(midiValue(1, { range: [0, 10], step: 3 })).toBe(9);
    expect(midiValue(0.5, { range: [0, 5] })).toBe(2.5);
  });
});
