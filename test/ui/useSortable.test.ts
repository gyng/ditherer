// @vitest-environment node
import { describe, expect, it } from "vitest";
import { landingIndex } from "@src/ui/useSortable";

const rows = [0, 40, 80, 120].map((top) => ({ top, height: 40 }));

describe("landingIndex", () => {
  it("stays put until half of a neighbor is covered", () => {
    expect(landingIndex(rows, 1, 40)).toBe(1);
    expect(landingIndex(rows, 1, 59)).toBe(1);
    expect(landingIndex(rows, 1, 61)).toBe(2);
    expect(landingIndex(rows, 1, 21)).toBe(1);
    expect(landingIndex(rows, 1, 19)).toBe(0);
  });

  it("reaches both ends", () => {
    expect(landingIndex(rows, 3, -8)).toBe(0);
    expect(landingIndex(rows, 0, 128)).toBe(3);
  });

  it("measures rows of different heights by their own middle", () => {
    const uneven = [
      { top: 0, height: 40 },
      { top: 40, height: 100 },
    ];
    expect(landingIndex(uneven, 0, 45)).toBe(0);
    expect(landingIndex(uneven, 0, 55)).toBe(1);
  });
});
