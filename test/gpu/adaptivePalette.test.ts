// @vitest-environment node
import { expect, it } from "vitest";
import { buildOctreePalette } from "filters/octreeQuantize";
import { buildMedianCutPalette, sampleMedianCutPalette } from "filters/medianCut";
import { planChain } from "../../packages/ditherer-filters/src/gpu/chain";
import type { WorkerFilterRequest } from "../../packages/ditherer-filters/src/workers/types";

// Five columns, repeated colours, a branch with many very close shades and
// sparse distant leaves. The previous renderer chose these palettes in order.
const image = Uint8Array.from(
  [
    [35, 2, 4],
    [33, 6, 0],
    [30, 1, 3],
    [34, 0, 4],
    [31, 1, 2],
    [36, 4, 2],
    [30, 1, 3],
    [38, 5, 3],
    [201, 20, 10],
    [9, 201, 2],
    [1, 3, 199],
    [204, 10, 13],
    [35, 2, 4],
    [31, 1, 2],
    [35, 2, 4],
  ].flatMap((c) => [...c, 255]),
);

it("retains fine octree branches even when every shade shares the same coarse cell", () => {
  const shades = Uint8Array.from({ length: 512 * 4 }, (_, i) =>
    i % 4 === 3 ? 255 : (((i >> 2) >> (3 * (i % 4))) & 7) * 2,
  );
  expect(buildOctreePalette(shades, 32, 16, 8, 1, "MERGE")).toEqual([
    [3, 3, 3],
    [3, 3, 11],
    [3, 11, 3],
    [3, 11, 11],
    [11, 3, 3],
    [11, 3, 11],
    [11, 11, 3],
    [11, 11, 11],
  ]);
});

it("keeps octree branch order, close shades, popularity and odd-grid sampling", () => {
  expect(buildOctreePalette(image, 5, 3, 5, 1, "MERGE")).toEqual([
    [31, 1, 3],
    [35, 3, 3],
    [1, 3, 199],
    [9, 201, 2],
    [203, 15, 12],
  ]);
  expect(buildOctreePalette(image, 5, 3, 5, 1, "POPULARITY")).toEqual([
    [31, 1, 3],
    [35, 2, 4],
    [34, 0, 4],
    [33, 6, 0],
    [36, 4, 2],
  ]);
  expect(buildOctreePalette(image, 5, 3, 4, 2, "MERGE")).toEqual([
    [31, 1, 3],
    [35, 2, 4],
    [1, 3, 199],
  ]);
});

it("preserves median-cut order when a split is tied and falls back from transparent grid samples", () => {
  expect(buildMedianCutPalette(image, 4, "MID")).toEqual([
    [31, 1, 2, 255],
    [9, 201, 2, 255],
    [35, 2, 4, 255],
    [201, 20, 10, 255],
  ]);
  expect(buildMedianCutPalette(image, 4, "FIRST")).toEqual([
    [34, 0, 4, 255],
    [1, 3, 199, 255],
    [35, 2, 4, 255],
    [38, 5, 3, 255],
  ]);
  const transparent = image.slice();
  for (const i of [0, 2, 4, 10, 12, 14]) transparent[i * 4 + 3] = 0;
  expect(sampleMedianCutPalette(transparent, 5, 3, 4, 2, "AVERAGE", "LAB")).toEqual(
    buildMedianCutPalette(transparent, 4, "AVERAGE", "LAB"),
  );
});

it.each(["Median Cut", "Octree Quantize", "K-means"])(
  "builds %s only from the current stage input",
  (name) => {
    const step = (filterName: string) => ({
      filterName,
      displayName: filterName,
      id: filterName,
      options: {},
    });
    const req: WorkerFilterRequest = {
      width: 5,
      height: 3,
      chain: [step(name)],
      imageData: image.buffer,
      stepOutputs: false,
      frameIndex: 1,
      degaussFrame: -2147483648,
      isAnimating: true,
      webglAcceleration: true,
      webgpu: true,
      wasmAcceleration: true,
      linearize: false,
      convertGrayscale: false,
      prevInputs: {},
      prevOutputs: {},
      emaMaps: {},
    };
    expect(planChain({ ...req, chain: [step(name), step("Invert")] })).not.toBeNull();
    expect(planChain({ ...req, chain: [step("Invert"), step(name)] })).not.toBeNull();
    expect(
      planChain({ ...req, chain: [step("Levels"), step("Pixelate"), step(name)] }),
    ).not.toBeNull();
    expect(planChain({ ...req, chain: [step("Bloom"), step(name)] })).toBeNull();
    expect(
      planChain({ ...req, chain: [step("Levels"), step(name), step("Motion Brush")] }),
    ).toBeNull();
    expect(
      planChain({ ...req, chain: [step("Levels"), step(name), step("Median Cut")] }),
    ).toBeNull();
    expect(
      planChain({ ...req, chain: [{ ...step("Flip"), mix: { strength: 0.2 } }, step(name)] }),
    ).toBeNull();
    expect(planChain({ ...req, inputBitmap: {} as ImageBitmap })).toBeNull();
  },
);
