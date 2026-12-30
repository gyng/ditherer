// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  stableTimeline,
  readStableSnapshot,
} from "../../packages/ditherer-filters/src/filters/stableDitherState";

const frame = (n: number, slot = 7, previous = true, moving = true, width = 3) =>
  stableTimeline(width, 1, slot, n, moving, previous);
const stored = (n: number) => new Uint8Array(32).fill(n).buffer;
describe("Stable Dither history", () => {
  it("keeps carried motion with its owner when the step in a slot changes", () => {
    const from = (id: string, n: number, trial = false) =>
      stableTimeline(3, 1, 17, n, true, true, trial, id);
    from("A", 0).commit(stored(1));
    from("A", 1).commit(stored(2));
    expect(from("B", 1, true).valid).toBe(false);
    expect(from("B", 2).mode).toBe("reset");
    expect(from("A", 2).previous).toEqual(stored(2));
    from("B", 2).commit(stored(3));
    expect(from("A", 3).mode).toBe("reset");
  });
  it("reuses current offsets but the prior color when editing a held frame", () => {
    const start = frame(0);
    expect(start.mode).toBe("reset");
    start.commit(stored(1));
    const follow = frame(1);
    expect(follow.mode).toBe("motion");
    follow.commit(stored(2));
    const again = frame(1);
    expect(again.mode).toBe("repeat");
    const pixels = readStableSnapshot(again, 3, 1);
    expect(new Uint8Array(pixels!)).toEqual(
      Uint8Array.from({ length: 32 }, (_, i) => (i < 8 ? 2 : 1)),
    );
    again.commit(stored(3));
    expect(frame(2).previous).toEqual(stored(3));
  });
  it("replays trials from the same source and ignores uncommitted frames", () => {
    frame(11, 5).commit(stored(1));
    frame(12, 5).commit(stored(2));
    const trial = stableTimeline(3, 1, 5, 12, true, true, true);
    expect(trial.mode).toBe("motion");
    expect(trial.previous).toEqual(stored(1));
    const skipped = frame(13, 5);
    expect(skipped.mode).toBe("motion");
    const retry = frame(14, 5);
    expect(retry.mode).toBe("motion");
    expect(retry.previous).toEqual(stored(2));
  });
  it("resets independently on source gaps, seeks, stills and resizes", () => {
    frame(20, 3).commit(stored(1));
    for (const draw of [
      frame(21, 4),
      frame(19, 3),
      frame(23, 3),
      frame(21, 3, false),
      frame(21, 3, true, false),
      frame(21, 3, true, true, 4),
    ]) {
      expect(draw.mode).toBe("reset");
      expect(draw.previous).toBeUndefined();
    }
    expect(frame(21, 3).mode).toBe("motion");
  });
});
