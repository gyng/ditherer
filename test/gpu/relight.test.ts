// @vitest-environment node
import { expect, it } from "vitest";
import { filterIndex } from "../../packages/ditherer-filters/src/filters";
import { relight } from "../../packages/ditherer-filters/src/gpu/neighborhoodEffectsRelight";
import { shapeLevels } from "../../packages/ditherer-filters/src/utils/shape";

const settings = filterIndex.Relight.defaults;

it("keeps brightness shadows on the reference sampler at nearest-texel boundaries", () => {
  const options = { ...settings, surface: "BRIGHTNESS", lightX: 1.1, depth: 1.5, material: "WET" };
  expect(relight(options, 1280, 720)).toBeNull();
  expect(relight({ ...options, shadows: 0 }, 1280, 720)).not.toBeNull();
  expect(relight({ ...options, surface: "SHAPE" }, 1280, 720)).not.toBeNull();
});

it("budgets the same coarse-to-fine depth textures on tiny and tall inputs", () => {
  expect(shapeLevels(7, 3)).toEqual([[7, 3, 40]]);
  expect(shapeLevels(83, 111)).toEqual([
    [12, 16, 40],
    [24, 32, 24],
    [48, 64, 12],
  ]);
  const shape = relight(settings, 83, 111)?.[0].render;
  const flat = relight({ ...settings, surface: "BRIGHTNESS", shadows: 0 }, 83, 111)?.[0].render;
  expect(flat?.bytes).toBe(83 * 111 * 8);
  expect(shape?.bytes).toBe(83 * 111 * 10 + (12 * 16 + 24 * 32 + 48 * 64) * 24);
});
