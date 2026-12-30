// @vitest-environment node
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { filterIndex } from "filters/index";
import { createPalette } from "../../packages/ditherer-filters/src/palettes/user";
import { nearest } from "../../packages/ditherer-filters/src/palettes";

// Run the software fallback with an exact, unpremultiplied buffer.
class Canvas {
  data: Uint8ClampedArray;
  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    this.data = new Uint8ClampedArray(width * height * 4);
  }
  getContext(type: string) {
    if (type !== "2d") return null;
    return {
      getImageData: () => ({ data: this.data.slice() }),
      putImageData: (image: ImageData) => this.data.set(image.data),
    };
  }
}

beforeAll(() => {
  vi.stubGlobal("OffscreenCanvas", Canvas);
  vi.stubGlobal(
    "ImageData",
    class {
      constructor(readonly data: Uint8ClampedArray) {}
    },
  );
});
afterAll(() => vi.unstubAllGlobals());

const source = new Canvas(16, 12);
for (let i = 0; i < source.data.length; i += 4) source.data.set([i >> 2, 190, 77, 165], i);

async function draw(name: string, options: Record<string, unknown>) {
  const filter = filterIndex[name];
  const result = await filter.func(source as unknown as OffscreenCanvas, {
    ...filter.defaults,
    ...options,
    _webglAcceleration: false,
    _wasmAcceleration: false,
  });
  return (result as unknown as Canvas).data;
}

const ink = [17, 109, 201, 255];
const palette = createPalette([ink]);

it.each(["Pinch", "Spherize", "Ripple", "Displace", "Chromatic aberration"])(
  "%s maps every pixel through the palette and preserves source alpha",
  async (name) => {
    const output = await draw(name, { palette });
    expect(output.every((v, i) => v === (i % 4 === 3 ? 165 : ink[i % 4]))).toBe(true);
  },
);

it("Stretch maps the exposed background as well as the picture", async () => {
  const output = await draw("Stretch", { scaleX: 0.5, palette });
  expect(Array.from(output.slice(0, 4))).toEqual(ink);
  expect(Array.from(output.slice(32, 36))).toEqual([17, 109, 201, 165]);
});

it("Mode 7 quantizes the whole picture including the generated sky or its blank fill", async () => {
  const camera = { horizon: 0.5, pitch: 0, fly: false };
  const two = await draw("Mode 7", { ...camera, palette: { ...nearest, options: { levels: 2 } } });
  expect(two.every((v) => v === 0 || v === 255)).toBe(true);
  for (const sky of [false, true]) {
    const result = await draw("Mode 7", { ...camera, sky, palette });
    expect(result.every((v, i) => v === ink[i % 4])).toBe(true);
  }
});

it("Polar Transform anchors the pole and the start of a turn to the first source column", async () => {
  const pole = 6 * source.width + 8;
  for (const angle of [-180, -90, 45, 180]) {
    const result = await draw("Polar Transform", { angle });
    expect(result[pole * 4]).toBe(0);
    if (Math.abs(angle) === 180) expect(result[(pole - 6) * 4]).toBe(11 * source.width);
  }
});
