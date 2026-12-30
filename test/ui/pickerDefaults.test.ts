// @vitest-environment node
import { expect, it } from "vitest";
import { filterIndex, filterList } from "@gyng/ditherer-filters";
import { freshFilter, pickedOptions } from "components/ChainList/pickerDefaults";

it("puts balls and cubes in a new diorama, but none in one saved before there were any", () => {
  const diorama = filterIndex["Path-Traced Diorama"];
  expect(diorama.options?.objects).toBe(0);
  expect(freshFilter(diorama, false).options?.objects).toBeGreaterThan(0);
});

it("gives a new halftone real inks, but keeps the picture of a saved one", () => {
  const halftone = filterIndex["CMYK Halftone"];
  expect(halftone.options).toMatchObject({ dotShape: "ROUND", inks: "IDEAL", gain: 0, black: 1 });
  expect(freshFilter(halftone, false).options).toMatchObject({ inks: "PROCESS" });
});

it("offers the same new defaults under the names of the looks browser", () => {
  const picked = pickedOptions(filterList);
  for (const { displayName, filter } of filterList) {
    const fresh = freshFilter(filter, false).options ?? {};
    const looks = { ...filter.options, ...picked[displayName] };
    expect({ ...looks, highPrecision: 0 }).toEqual({ ...fresh, highPrecision: 0 });
  }
  expect(picked["CMYK halftone"]).toMatchObject({ inks: "PROCESS" });
});
