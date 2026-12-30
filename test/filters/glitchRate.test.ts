import { Blob } from "node:buffer";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { runFilterChain, type FilterOptionValues } from "@gyng/ditherer-filters";
import { renderPreview } from "utils/renderPreview";
import glitch, { IMAGE_BMP } from "filters/glitchblob";
import { runWorkerFilterRequest } from "workers/filterWorker";

// jsdom records canvas commands without painting. Capture the RGB channels
// of the completed picture, including when the worker owns its canvas.
let pixels: Uint8Array | undefined;
beforeEach(() => {
  pixels = undefined;
  vi.stubGlobal("Blob", Blob);
  vi.spyOn(CanvasRenderingContext2D.prototype, "putImageData").mockImplementation((image) => {
    pixels = Uint8Array.from(image.data.filter((_v, i) => i % 4 !== 3));
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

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

it("applies BMP damage even when a bitmap renderer owns the input canvas", async () => {
  const input = document.createElement("canvas");
  input.width = input.height = 32;
  Object.defineProperty(input, "getContext", { value: () => null });
  await glitch.func(input, { ...glitch.defaults, ...options, _mediaTime: 0 });
  expect(pixels?.some((v) => v !== 0)).toBe(true);
  expect(pixels).toEqual(await draw(0, 0));
});

it("releases each decoded compressed image after compositing its frame", async () => {
  const close = vi.fn();
  vi.stubGlobal("createImageBitmap", async () =>
    Object.assign(document.createElement("canvas"), { close }),
  );
  const input = document.createElement("canvas");
  await glitch.func(input, glitch.defaults);
  expect(close).toHaveBeenCalledOnce();
});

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

it("builds cumulative damage in playback time, drops old hits and reconstructs it after seeking", async () => {
  const single = { newDamage: "rate", rate: 4 };
  const cumulative = { ...single, newDamage: "cumulative", patterns: 3 };
  // With only Scramble data on a black image, each hit is a bytewise XOR.
  // The combined runs can be reconstructed from separate single patterns.
  const pattern = (tick: number) => draw(77, 10, tick / 4, single);
  const a = await pattern(0);
  const b = await pattern(1);
  const c = await pattern(2);
  const d = await pattern(3);
  expect(await draw(99, 3, 0, cumulative)).toEqual(a);
  expect(await draw(100, 3, 0.25, cumulative)).toEqual(a.map((v, i) => v ^ b[i]));
  const late = b.map((v, i) => v ^ c[i] ^ d[i]);
  expect(await draw(133, 19, 0.98, cumulative)).toEqual(late);
  expect(await draw(134, 19, 0.5, cumulative)).toEqual(a.map((v, i) => v ^ b[i] ^ c[i]));
  expect(await draw(140, 11, 0.75, cumulative)).toEqual(late);
  const held = { hold: true, seed: 3 };
  expect(await draw(140, 11, 0.75, { ...cumulative, ...held })).toEqual(await draw(1, 0, 0, held));
});

it("can still change every redraw or hold one seed regardless of rate", async () => {
  const redraw = { newDamage: "redraw" };
  expect(await draw(0, 0, 0, redraw)).not.toEqual(await draw(1, 0, 0, redraw));
  const held = { ...redraw, hold: true, seed: 8 };
  expect(await draw(0, 0, 0, held)).toEqual(await draw(57, 2, 2, held));
});

it.each([{}, { newDamage: "cumulative", rate: 12, patterns: 3 }])(
  "uses the same damage in the preview worker and the page export runtime with %o",
  async (settings) => {
    const expected = await draw(3, 0.125, 0.35, settings);
    pixels = undefined;
    await runWorkerFilterRequest(
      {
        width: 32,
        height: 32,
        imageData: new ArrayBuffer(32 * 32 * 4),
        chain: [
          {
            id: "g",
            filterName: "Glitch",
            displayName: "Glitch",
            options: { ...options, ...settings },
          },
        ],
        frameIndex: 90,
        mediaTime: 0.125,
        playbackTime: 0.35,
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
  },
);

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
