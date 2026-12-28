// @vitest-environment node
import { expect, it } from "vitest";
import { archivedFilters, filterList } from "@gyng/ditherer-filters";
import { atlasTile } from "components/ChainList/lookAtlas";
import { CHAIN_PRESETS } from "components/ChainList/presets";
import { filterTile } from "components/FilterPicker/filterAtlas";

// Run `npm run looks` when one of these names something.

it("has a picture of every premade chain", () => {
  const missing = CHAIN_PRESETS.filter((preset) => !atlasTile(preset.filters));
  expect(missing.map((preset) => preset.name)).toEqual([]);
});

it("has a picture of every filter", () => {
  const names = [...filterList, ...archivedFilters].flatMap((entry) =>
    entry ? [entry.displayName] : [],
  );
  expect(names.filter((name) => name !== "None" && !filterTile(name))).toEqual([]);
});
