// @vitest-environment node
import { expect, it } from "vitest";
import { filterList } from "@gyng/ditherer-filters";

it("says what every filter and each of its settings does", () => {
  const missing = filterList.flatMap(({ displayName, filter }) => [
    ...(filter.description ? [] : [displayName]),
    ...Object.entries(filter.optionTypes ?? {})
      .filter(([, option]) => !option.desc)
      .map(([name]) => `${displayName}: ${name}`),
  ]);
  expect(missing).toEqual([]);
});
