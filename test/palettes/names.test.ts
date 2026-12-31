// @vitest-environment node
import { expect, it } from "vitest";
import { ARCHIVED_THEMES, getThemeName, THEME_CATEGORIES } from "@gyng/ditherer-filters";

const keys = [
  ...Object.values(THEME_CATEGORIES).flatMap((entries) => entries.map(({ key }) => key)),
  ...Object.keys(ARCHIVED_THEMES),
];

it("gives each palette a name of its own", () => {
  const names = keys.map(getThemeName);
  expect(names.filter((name) => /_|^[a-z]/.test(name))).toEqual([]);
  expect(new Set(names).size).toBe(new Set(keys).size);
  expect(getThemeName("NEON_MAP")).toBe("Neon Map");
});
