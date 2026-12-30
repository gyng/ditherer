// @vitest-environment node
import { describe, expect, it } from "vitest";
import { filterList, type FilterDefinition } from "@gyng/ditherer-filters";
import type { ChainEntry } from "reducers/filters";
import { cameraEntry, turnCamera } from "utils/camera";

const withCamera = filterList.filter(({ filter }) => filter.camera);
const filterOf = (name: string) =>
  filterList.find(({ displayName }) => displayName === name)!.filter as FilterDefinition;
const entry = (name: string, enabled = true) =>
  ({ id: name, displayName: name, filter: filterOf(name), enabled }) as ChainEntry;

describe("turnCamera", () => {
  it.each(withCamera.map(({ displayName }) => displayName))(
    "keeps the settings of %s within their range",
    (name) => {
      const { optionTypes, camera } = filterOf(name);
      for (const by of [-20, -0.3, 0.3, 20]) {
        const values = turnCamera(filterOf(name), {}, by, by);
        expect(Object.keys(values)).toEqual([camera!.across[0], camera!.down[0]]);
        for (const [option, value] of Object.entries(values)) {
          const [low, high] = (optionTypes![option] as { range: number[] }).range;
          expect(value).toBeGreaterThanOrEqual(low);
          expect(value).toBeLessThanOrEqual(high);
        }
      }
    },
  );

  it("goes on past a full turn, and stops where the range is not one", () => {
    const from = { yaw: -170, pitch: 75 };
    expect(turnCamera(filterOf("Voxel Landscape"), from, 0.25, 0.5)).toEqual({
      yaw: 145,
      pitch: 80,
    });
  });

  it("starts from the default where a saved look has no such setting", () => {
    expect(turnCamera(filterOf("Portal Hall"), {}, -0.5, 0)).toEqual({ yaw: 90, pitch: 0 });
  });
});

describe("cameraEntry", () => {
  it("takes the selected filter, or else the last one that is on", () => {
    const chain = [entry("Voxel Landscape"), entry("Portal Hall"), entry("Grayscale")];
    expect(cameraEntry(chain, 0)?.index).toBe(0);
    expect(cameraEntry(chain, 2)?.index).toBe(1);
    expect(cameraEntry([entry("Voxel Landscape", false), entry("Grayscale")], 0)).toBeNull();
  });
});
