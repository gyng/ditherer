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
const box: [number, number] = [120, 120];
const each = (of: (x: number, y: number) => number, margin = 0) => {
  const values: number[] = [];
  for (let y = margin; y < box[1] - margin; y++)
    for (let x = margin; x < box[0] - margin; x++) values.push(of(x, y));
  return values;
};
const average = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length;
const frameOf = (value: (x: number) => number) =>
  new Uint8ClampedArray(
    Array.from({ length: box[0] * box[1] }, (_, i) => {
      const v = value(i % box[0]);
      return [v, v, v, 255];
    }).flat(),
  );

const checks: Record<string, () => string | undefined> = {
  // Middle gray stays, and the grain spreads density as on the datasheet: 17 thousandths for
  // black and white 400 at a density of 1, through a hole of 0.048 mm.
  "Film Stock": () => {
    const at = draw("Film Stock", box, () => 117, { stock: "BW_400", halation: 0, format: "F16" });
    const density = each((x, y) => -Math.log10(Math.max(1, at(x, y)) / 255) * 2.2);
    const mean = average(density);
    const spread = Math.sqrt(average(density.map((v) => (v - mean) ** 2)));
    const pixel = 10260 / 120;
    // A negative at middle gray has a density of 1.1, and its print a contrast of 1.6.
    const wanted = 0.017 * (42.5 / pixel) * Math.sqrt(1.1) * 1.6;
    return Math.abs(mean - 0.745) < 0.02 && Math.abs(spread / wanted - 1) < 0.2
      ? undefined
      : `density ${mean.toFixed(3)}, spread ${spread.toFixed(4)} instead of ${wanted.toFixed(4)}`;
  },
  // A light leaves a streak in its own columns only, and noise falls as the light rises.
  "CCD Camera": () => {
    const lamp = (x: number, y: number) => (x > 50 && x < 70 && y > 50 && y < 70 ? 255 : 30);
    const at = draw("CCD Camera", box, lamp, { smear: 1, iso: 50 });
    const inColumn = average([5, 10, 15, 100, 110].map((y) => at(60, y)));
    const beside = average([5, 10, 15, 100, 110].map((y) => at(20, y)));
    const rough = (level: number) => {
      const flat = draw("CCD Camera", box, () => level, { iso: 1600, punch: 0, sharpen: 0 });
      const light = each((x, y) => (flat(x, y) / 255) ** 2.2, 40);
      const mean = average(light);
      return Math.sqrt(average(light.map((v) => (v - mean) ** 2))) / mean;
    };
    const [dark, bright] = [rough(60), rough(150)];
    return inColumn > beside + 25 && dark > bright * 1.5
      ? undefined
      : `streak ${inColumn} beside ${beside}, noise ${dark.toFixed(3)} and ${bright.toFixed(3)}`;
  },
  // The three dyes together leave gray neutral.
  Autochrome: () => {
    const at = draw("Autochrome", box, () => 128, { visible: 1, soot: 0 });
    const [r, g, b] = [0, 1, 2].map((c) => average(each((x, y) => (at(x, y, c) / 255) ** 2.2)));
    return Math.max(r, g, b) > Math.min(r, g, b) * 1.12
      ? `gray becomes ${[r, g, b].map((v) => v.toFixed(3))}`
      : undefined;
  },
  // Blue comes out light and red dark, though the eye sees them the other way around.
  "Wet Plate": () => {
    const plain = { flaws: 0, edges: 0 };
    const [red, blue] = [
      [200, 40, 40],
      [70, 70, 200],
    ].map((color) => average(each(draw("Wet Plate", box, () => color, plain))));
    return blue > red + 60 ? undefined : `red gives ${red}, blue ${blue}`;
  },
  // A gray that stands still has no fringe, and one that moved has red on one side only.
  "Two-Color Cinema": () => {
    const bar = (from: number) => (x: number) => (x >= from && x < from + 30 ? 220 : 20);
    const at = draw("Two-Color Cinema", box, bar(50), { _prevInput: frameOf(bar(40)) });
    const tint = (x: number) => at(x, 60, 0) - at(x, 60, 1);
    return tint(75) > 60 && tint(45) < -60 && Math.abs(tint(65)) < 40
      ? undefined
      : `tints are ${[45, 65, 75].map(tint)}`;
  },
  // A pixel fires for a change of ratio, whatever the brightness, and otherwise stays silent.
  "Event Camera": () => {
    const run = (now: number, before: number) =>
      draw("Event Camera", box, () => now, {
        shake: 0,
        noise: 0,
        _prevInput: frameOf(() => before),
      })(60, 60);
    const seen = [run(120, 120), run(130, 124), run(160, 120), run(80, 110)];
    return Math.abs(seen[0] - 128) < 2 &&
      Math.abs(seen[1] - 128) < 2 &&
      seen[2] > 180 &&
      seen[3] < 75
      ? undefined
      : `the levels are ${seen}`;
  },
  // A line stays after what drew it is gone, at one brightness, until the screen is erased.
  "Storage Tube": () => {
    const options = { fill: 0, hold: 60 };
    const first = draw("Storage Tube", box, (x) => (x < 60 ? 0 : 255), options, 9);
    const kept = new Uint8ClampedArray(
      Array.from({ length: box[0] * box[1] * 4 }, (_, i) =>
        i % 4 === 3 ? 255 : first((i >> 2) % box[0], Math.floor((i >> 2) / box[0]), i % 4),
      ),
    );
    const later = (frame: number) =>
      draw("Storage Tube", box, () => 0, { ...options, _prevOutput: kept }, frame)(60, 60);
    return later(10) > 120 && later(62) < 60
      ? undefined
      : `after ${later(10)}, erased ${later(62)}`;
  },
  // With L looks the strength of the speckle varies by one part in the root of L.
  "Satellite Radar": () => {
    for (const looks of [4, 16]) {
      const options = { looks, cell: 1, gain: -1.5, height: 0 };
      const power = each(draw("Satellite Radar", box, () => 150, options)).map((v) => v * v);
      const mean = average(power);
      const spread = Math.sqrt(average(power.map((v) => (v - mean) ** 2))) / mean;
      if (Math.abs(spread * Math.sqrt(looks) - 1) > 0.15)
        return `${looks} looks spread by ${spread.toFixed(3)}`;
    }
    // Flat ground sends one echo, however high it lies.
    const levels = [0, 0.01, 0.2].map((height) =>
      average(
        each(
          draw("Satellite Radar", box, () => 100, { height, speckle: 0, gain: -2 }),
          40,
        ),
      ),
    );
    if (Math.max(...levels) - Math.min(...levels) > 3) return `flat ground shows ${levels}`;
    return undefined;
  },
};

export async function runNewDeviceContracts(): Promise<CheckResult> {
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
