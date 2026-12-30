// @vitest-environment node
import { expect, it } from "vitest";
import { filterIndex } from "../../packages/ditherer-filters/src/filters";
import { user } from "../../packages/ditherer-filters/src/palettes";
import { candidate } from "../../packages/ditherer-filters/src/gpu/candidate";
import { paletteColorsFor } from "../../packages/ditherer-filters/src/filters/nCandidateDither";
import { deserializeOptions } from "../../packages/ditherer-filters/src/workers/options";
import { serializeOptions } from "../../src/utils/serializeOptions";

const defaults = filterIndex["N-Candidate"].defaults;

it("matches explicit linear mixing while respecting an explicit LIQ working space", () => {
  const linear = candidate({ ...defaults, colorspace: "LINEAR" }, false);
  const liq = candidate({ ...defaults, colorspace: "LIQ" }, false);
  expect(linear).not.toBeNull();
  expect(liq).not.toBeNull();
  expect(linear).not.toEqual(liq);
  expect(candidate({ ...defaults, colorspace: "SRGB" }, true)).toEqual(linear);
  expect(candidate({ ...defaults, colorspace: "LIQ" }, true)).toEqual(liq);
});

it("preserves the reduced colors and their order when a large custom palette crosses the worker boundary", () => {
  const colors = Array.from({ length: 256 }, (_, i) => [i, i ^ 127, 255 - i, 255]);
  const palette = { ...user, options: { colors } };
  const sent = structuredClone(serializeOptions({ ...defaults, palette }));
  const planned = candidate(deserializeOptions(sent), false);
  expect(planned).not.toBeNull();
  const reduced = paletteColorsFor(palette);
  expect(candidate({ ...defaults, palette: { options: { colors: reduced } } }, false)).toEqual(
    planned,
  );
});

it.each([
  { palette: { options: { levels: Infinity } } },
  {
    palette: {
      options: {
        colors: [
          [255, 0],
          [0, 0, 0],
        ],
      },
    },
  },
  { palette: { options: { colors: [[1, 2, 300]] } } },
  { candidates: "8" },
  { constantT: NaN },
  { colorspace: "unknown" },
  { algo: "unknown" },
])("defers malformed or unsupported candidate options to the reference path", (settings) => {
  expect(candidate({ ...defaults, ...settings }, false)).toBeNull();
});
