// @vitest-environment node
import { describe, expect, it } from "vitest";
import { THEMES, THEME_CATEGORIES } from "palettes/user";

const listed = Object.values(THEME_CATEGORIES).flat();
const light = ([r, g, b]: number[]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

describe("palettes to choose from", () => {
  it("lists each one once, with a description", () => {
    const keys = listed.map(({ key }) => key);
    expect(new Set(keys).size).toBe(keys.length);
    expect([...keys].sort()).toEqual(
      Object.keys(THEMES)
        .filter((key) => key !== "EMPTY")
        .sort(),
    );
    expect(listed.filter(({ desc }) => !desc)).toEqual([]);
  });

  it("has no two with the same colors", () => {
    const seen = new Map<string, string>();
    for (const { key } of listed) {
      const colors = [...new Set(THEMES[key].map((color) => color.slice(0, 3).join()))].sort();
      const same = seen.get(colors.join(";"));
      expect(same, `${key} is ${same}`).toBeUndefined();
      seen.set(colors.join(";"), key);
    }
  });

  it("has a shadow and a light in each, or dithering has nothing to mix", () => {
    for (const { key } of listed) {
      const tones = THEMES[key].map(light);
      expect(Math.max(...tones) - Math.min(...tones), key).toBeGreaterThan(50);
    }
  });

  it("knows the brown of CGA", () => {
    expect(THEMES.CGA).toContainEqual([170, 85, 0, 255]);
    expect(THEMES.CGA).not.toContainEqual([170, 170, 0, 255]);
  });
});
