// @vitest-environment node
import { describe, expect, it } from "vitest";
import { clearMark, markEnd, markStart, moveMark } from "utils/marks";

describe("marks", () => {
  it("marks from or up to a place, with either set first", () => {
    expect(markStart(null, 3, 10)).toEqual({ start: 3, end: 10 });
    expect(markEnd(null, 7, 10)).toEqual({ start: 0, end: 7 });
    expect(markEnd(markStart(null, 3, 10), 7, 10)).toEqual({ start: 3, end: 7 });
    expect(markStart(markEnd(null, 7, 10), 3, 10)).toEqual({ start: 3, end: 7 });
  });

  it("drops the other mark when the new one passes it", () => {
    expect(markStart({ start: 1, end: 4 }, 6, 10)).toEqual({ start: 6, end: 10 });
    expect(markEnd({ start: 5, end: 8 }, 2, 10)).toEqual({ start: 0, end: 2 });
  });

  it("never marks nothing at all", () => {
    for (const { start, end } of [markStart(null, 10, 10), markEnd(null, 0, 10)])
      expect(end).toBeGreaterThan(start);
  });

  it("moves a mark up to the other, and clears one at a time", () => {
    const marks = { start: 3, end: 7 };
    expect(moveMark(marks, "start", 5, 10)).toEqual({ start: 5, end: 7 });
    expect(moveMark(marks, "end", 20, 10)).toEqual({ start: 3, end: 10 });
    const met = moveMark(marks, "start", 9, 10);
    expect(met.end).toBe(7);
    expect(met.start).toBeLessThan(7);

    expect(clearMark(marks, "start", 10)).toEqual({ start: 0, end: 7 });
    expect(clearMark(marks, "end", 10)).toEqual({ start: 3, end: 10 });
    expect(clearMark({ start: 0, end: 7 }, "end", 10)).toBeNull();
  });
});
