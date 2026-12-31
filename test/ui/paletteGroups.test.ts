// @vitest-environment node
import { expect, it } from "vitest";
import { THEME_CATEGORIES } from "@gyng/ditherer-filters";
import { PALETTE_GROUPS } from "@src/ui/controls/paletteGroups";

it("puts each palette category under one pill", () => {
  const grouped = Object.values(PALETTE_GROUPS).flat();
  expect([...grouped].sort()).toEqual(Object.keys(THEME_CATEGORIES).sort());
});
