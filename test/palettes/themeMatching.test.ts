// @vitest-environment node
import { describe, expect, it } from "vitest";

import { THEMES, findMatchingThemeKey, getThemeDescription } from "palettes/user";

describe("theme matching", () => {
  it("matches built-in themes by color content instead of array identity", () => {
    const cloned = THEMES.BATHHOUSE.map((color) => [...color]);

    expect(cloned).not.toBe(THEMES.BATHHOUSE);
    expect(findMatchingThemeKey(cloned)).toBe("BATHHOUSE");
  });

  it("recognizes archived colors without changing the default catalog or ambiguous matches", () => {
    expect(Object.keys(THEMES)).not.toContain("HYPERCARD");
    expect(findMatchingThemeKey(structuredClone(THEMES.HYPERCARD))).toBe("HYPERCARD");
    const colors = structuredClone(THEMES.TIC80);
    expect(findMatchingThemeKey(colors)).toBe("DAWNBRINGER_16");
    expect(findMatchingThemeKey(colors, "TIC80")).toBe("TIC80");
    expect(findMatchingThemeKey(THEMES.BATHHOUSE, "TIC80")).toBe("BATHHOUSE");
  });

  it("returns null for custom palettes with no exact theme match", () => {
    expect(
      findMatchingThemeKey([
        [1, 2, 3, 255],
        [4, 5, 6, 255],
      ]),
    ).toBe(null);
  });

  it("can look up the matching theme description", () => {
    expect(getThemeDescription("BATHHOUSE")).toContain("Spirit bathhouse");
  });
});
