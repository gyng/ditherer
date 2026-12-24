// @vitest-environment node
import { filterList } from "@gyng/ditherer-filters";
import { expect, it } from "vitest";
import { CHAIN_PRESETS } from "components/ChainList/presets";
import { resolvePresetFilter } from "components/ChainList/randomLook";

it("starts a named version of a filter from its own options, also in a look", () => {
  const byName = new Map(filterList.map((entry) => [entry.displayName, entry.filter]));
  for (const { displayName, filter } of filterList)
    expect(filter.defaults ?? filter.options, displayName).toMatchObject(filter.options ?? {});
  for (const look of CHAIN_PRESETS)
    for (const entry of look.filters)
      if (!entry.options)
        expect(
          resolvePresetFilter(entry)?.filter.options,
          `${look.name}: ${entry.name}`,
        ).toMatchObject(byName.get(entry.name)?.options ?? {});
});
