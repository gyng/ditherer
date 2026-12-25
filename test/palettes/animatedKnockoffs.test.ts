// @vitest-environment node
import { describe, expect, it } from "vitest";

import { THEMES, THEME_CATEGORIES } from "palettes/user";

describe("Animated Knockoffs theme category", () => {
  it("exposes only wired, non-empty palette presets", () => {
    const entries = THEME_CATEGORIES["Animated Knockoffs"];

    expect(entries).toBeDefined();
    expect(entries.length).toBeGreaterThan(0);

    entries.forEach(({ key }) => {
      expect(THEMES[key], `missing theme for ${key}`).toBeDefined();
      expect(Array.isArray(THEMES[key]), `theme ${key} should be an array`).toBe(true);
      expect(THEMES[key].length, `theme ${key} should not be empty`).toBeGreaterThan(0);
    });
  });

  it.each(["Anime", "Animated Knockoffs"])("reaches from shadow to light in %s", (category) => {
    for (const { key } of THEME_CATEGORIES[category]) {
      const light = THEMES[key].map(([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b);
      expect(Math.min(...light), `${key} has no dark color`).toBeLessThan(60);
      expect(Math.max(...light), `${key} has no light color`).toBeGreaterThan(200);
    }
  });
});
