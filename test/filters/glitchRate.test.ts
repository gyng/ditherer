import { Blob } from "node:buffer";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { runFilterChain, type FilterOptionValues } from "@gyng/ditherer-filters";
import { renderPreview } from "utils/renderPreview";
import glitch, { IMAGE_BMP } from "filters/glitchblob";
import { runWorkerFilterRequest } from "workers/filterWorker";

// BMP stores raw pixels. Read those before the browser decoder, which jsdom lacks.
let pixels: Uint8Array | undefined;
beforeEach(() => {
  vi.stubGlobal("Blob", Blob);
  vi.stubGlobal("createImageBitmap", async (blob: Blob) => {
    pixels = new Uint8Array(await blob.arrayBuffer()).slice(54);
    return document.createElement("canvas");
  });
});
afterEach(() => vi.unstubAllGlobals());

const options = { format: IMAGE_BMP, errTranspose: false, errSubstitute: true, errors: 8 };
const draw = async (
  frameIndex: number,
  mediaTime: number,
  playbackTime = mediaTime,
  settings: FilterOptionValues = {},
  place = 0,
) => {
  pixels = undefined;
  const input = document.createElement("canvas");
  input.width = input.height = 32;
  const entry = { id: "damage", filter: "Glitch", options: { ...options, ...settings } };
  await runFilterChain(
    input,
    place ? [{ ...entry, id: "first" }, entry] : [entry],
    {},
    { frameIndex, mediaTime, playbackTime, hasVideoInput: true },
  );
  expect(pixels).toHaveLength(32 * 32 * 3);
  return pixels!;
};

it("defaults old looks to the source frame, including after seeking back", async () => {
  const first = await draw(3, 0, 0.01);
  expect(await draw(4, 0, 0.03)).toEqual(first);
  expect(await draw(5, 1 / 24)).not.toEqual(first);
  expect(await draw(200, 0)).toEqual(first);
  expect(await draw(3, 0, 0, {}, 1)).not.toEqual(first);
});

it("holds damage across changing source frames and ticks on the playback clock", async () => {
  const rate = { newDamage: "rate", rate: 12 };
  const first = await draw(1, 0, 0, rate);
  expect(await draw(100, 1 / 24, 0.08, rate)).toEqual(first);
  expect(await draw(100, 1 / 24, 1 / 12, rate)).not.toEqual(first);
  expect(await draw(201, 0, 0, rate)).toEqual(first);
});

it("can still change every redraw or hold one seed regardless of rate", async () => {
  const redraw = { newDamage: "redraw" };
  expect(await draw(0, 0, 0, redraw)).not.toEqual(await draw(1, 0, 0, redraw));
  const held = { ...redraw, hold: true, seed: 8 };
  expect(await draw(0, 0, 0, held)).toEqual(await draw(57, 2, 2, held));
});

it("uses the same damage in the preview worker and the page export runtime", async () => {
  const expected = await draw(3, 0.125);
  pixels = undefined;
  await runWorkerFilterRequest(
    {
      width: 32,
      height: 32,
      imageData: new ArrayBuffer(32 * 32 * 4),
      chain: [{ id: "g", filterName: "Glitch", displayName: "Glitch", options }],
      frameIndex: 90,
      mediaTime: 0.125,
      playbackTime: 0.15,
      hasVideoInput: true,
      isAnimating: true,
      linearize: false,
      wasmAcceleration: false,
      webglAcceleration: false,
      convertGrayscale: false,
      prevOutputs: {},
      prevInputs: {},
      emaMaps: {},
      degaussFrame: -1,
    },
    (width, height) => Object.assign(document.createElement("canvas"), { width, height }),
  );
  expect(pixels).toEqual(expected);
});

it("uses the completed async Glitch picture in previews without workers", async () => {
  const input = document.createElement("canvas");
  input.width = input.height = 32;
  const preview = await renderPreview({
    input,
    steps: [{ name: "Glitch", filter: glitch, options: { ...glitch.defaults, ...options } }],
    history: new Map(),
    frameIndex: 9,
    mediaTime: 1.25,
    isAnimating: true,
    hasVideoInput: true,
  });
  expect(preview).not.toBe(input);
  expect(pixels).toEqual(await draw(12, 1.25));
});
