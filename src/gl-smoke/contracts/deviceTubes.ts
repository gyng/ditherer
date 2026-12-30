import { filterIndex } from "@gyng/ditherer-filters";
import { canvasPixels } from "../fixtures";
import type { CheckResult } from "../types";

type Picture = (x: number, y: number) => number | number[];
type Pixel = (x: number, y: number, channel?: number) => number;

function draw(
  name: string,
  [width, height]: [number, number],
  picture: Picture,
  options: Record<string, unknown> = {},
  frame = 0,
): Pixel {
  const filter = filterIndex[name];
  if (!filter) throw Error("missing from the registry");
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const image = new ImageData(width, height);
  for (let i = 0; i < width * height; i++) {
    const color = picture(i % width, Math.floor(i / width));
    image.data.set(typeof color === "number" ? [color, color, color, 255] : [...color, 255], i * 4);
  }
  canvas.getContext("2d", { willReadFrequently: true })!.putImageData(image, 0, 0);
  const out = canvasPixels(
    filter.func(canvas, {
      ...filter.defaults,
      ...options,
      _frameIndex: frame,
      _webglAcceleration: true,
    }) as HTMLCanvasElement,
  );
  if (!out || out.length !== image.data.length) throw Error("readback failed");
  return (x, y, channel = 1) => out[4 * (y * width + x) + channel];
}
const luminance = (byte: number) => {
  const v = byte / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
/** The mean light of a flat picture. */
const meanLight = (at: Pixel, [w, h]: [number, number]) => {
  let sum = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) sum += luminance(at(x, y));
  return sum / (w * h);
};
/** The rows where a column is brightest. */
const lines = (at: Pixel, x: number, h: number) => {
  const row = (y: number) => [0, 1, 2, 3, 4, 5].reduce((sum, i) => sum + at(x + i, y), 0);
  const found: number[] = [];
  for (let y = 1; y < h - 1; y++) if (row(y) > row(y - 1) && row(y) >= row(y + 1)) found.push(y);
  return found;
};
const size: [number, number] = [240, 240];
const tube = { tubeProfile: "CUSTOM", visibleScanlines: 15, bloom: false, vignette: 0 };

const checks: Record<string, () => string | undefined> = {
  // The gaps between the lines take no light away. The lines bend with the glass, and
  // carry one row of the signal, so detail finer than a line does not show inside one.
  rgbStripe: () => {
    const gray = meanLight(
      draw("rgbStripe", size, () => 128, tube),
      size,
    );
    if (Math.abs(gray - luminance(128)) > 0.03) return `gray gives ${gray.toFixed(3)} light`;
    const bent = draw("rgbStripe", size, () => 128, { ...tube, curvature: 0.4 });
    const [middle, side] = [lines(bent, 118, 240)[1], lines(bent, 30, 240)[1]];
    if (!(Math.abs(middle - side) >= 3)) return `the second line is at ${middle} and ${side}`;
    const plain = { ...tube, beamSpread: 0, strength: 0 };
    const at = draw("rgbStripe", size, (_, y) => (y % 2) * 255, plain);
    const inside = [1, 2, 3, 4, 5, 6].map((y) => at(120, 112 + y));
    return inside.every((v, i) => !i || v >= inside[i - 1] - 1)
      ? undefined
      : `fine rows show inside a line: ${inside}`;
  },
  Scanline: () => {
    const got = meanLight(
      draw("Scanline", size, () => 128, { visibleScanlines: 20 }),
      size,
    );
    return Math.abs(got - luminance(128)) > 0.01 ? `gray gives ${got.toFixed(3)} light` : undefined;
  },
  // A phase error in PAL weakens the color and keeps its hue.
  "Vintage TV": () => {
    const clean = { system: "PAL", glow: 0, banding: 0, rfNoise: 0, scanlineStrength: 0 };
    const at = draw("Vintage TV", [32, 32], () => [180, 90, 90], { ...clean, tuningError: 30 });
    return Math.abs(at(16, 16, 1) - at(16, 16, 2)) > 2
      ? `red turns to ${[0, 1, 2].map((c) => at(16, 16, c))}`
      : undefined;
  },
};

export async function runTubeDeviceContracts(): Promise<CheckResult> {
  const errors: string[] = [];
  for (const [name, check] of Object.entries(checks)) {
    try {
      const reason = check();
      if (reason) errors.push(`${name}: ${reason}`);
    } catch (error) {
      errors.push(`${name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return errors.length ? { ok: false, reason: errors.join("; ") } : { ok: true };
}
