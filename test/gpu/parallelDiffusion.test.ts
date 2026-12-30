// @vitest-environment node
import { expect, it } from "vitest";
import { filterIndex } from "../../packages/ditherer-filters/src/filters";
import { createPalette, THEMES } from "../../packages/ditherer-filters/src/palettes/user";
import { parallelDiffusion } from "../../packages/ditherer-filters/src/gpu/parallelDiffusion";

const riemersma = (options: Record<string, unknown>) =>
  parallelDiffusion("Riemersma", { ...filterIndex.Riemersma.defaults, ...options }, 256, 192);

it("keeps feedback above unity on the continuous Hilbert traversal", () => {
  const long = { memoryLength: 96, falloffRatio: 0.48 };
  expect(riemersma(long)).not.toBeNull();
  expect(riemersma({ ...long, errorStrength: 1.05 })).toBeNull();
});

it("allows ordinary Riemersma palettes but keeps long custom-ink histories intact", () => {
  const palette = createPalette(THEMES.MONDRIAN);
  expect(riemersma({ palette })).not.toBeNull();
  expect(riemersma({ palette, memoryLength: 16, falloffRatio: 0.5 })).not.toBeNull();
  expect(riemersma({ palette, memoryLength: 32, falloffRatio: 0.5 })).toBeNull();
  expect(riemersma({ palette, memoryLength: 96, falloffRatio: 0.48 })).toBeNull();
});
