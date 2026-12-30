import { filterIndex } from "@gyng/ditherer-filters";
import { canvasPixels } from "../fixtures";
import type { CheckResult } from "../types";

type Picture = (x: number, y: number) => number | number[];
type Pixels = Uint8ClampedArray;

const paint = (width: number, height: number, picture: Picture) => {
  const image = new ImageData(width, height);
  for (let i = 0; i < width * height; i++) {
    const color = picture(i % width, Math.floor(i / width));
    image.data.set(typeof color === "number" ? [color, color, color, 255] : [...color, 255], i * 4);
  }
  return image;
};

/** Draws with the defaults of the filter itself, apart from `options`. */
function draw(
  name: string,
  [width, height]: [number, number],
  picture: Picture,
  options: Record<string, unknown> = {},
): Pixels {
  const filter = filterIndex[name];
  if (!filter) throw Error("missing from the registry");
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  canvas
    .getContext("2d", { willReadFrequently: true })!
    .putImageData(paint(width, height, picture), 0, 0);
  const out = canvasPixels(
    filter.func(canvas, {
      ...filter.defaults,
      _frameIndex: 0,
      ...options,
      _webglAcceleration: true,
    }) as HTMLCanvasElement,
  );
  if (!out || out.length !== width * height * 4) throw Error("readback failed");
  return out;
}
const light = (byte: number) =>
  byte / 255 <= 0.04045 ? byte / 255 / 12.92 : ((byte / 255 + 0.055) / 1.055) ** 2.4;
/** One channel of the picture as light. */
const lightOf = (pixels: Pixels, channel: number) =>
  Array.from({ length: pixels.length / 4 }, (_, i) => light(pixels[i * 4 + channel]));
const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length;
const means = (pixels: Pixels) => [0, 1, 2].map((c) => mean(lightOf(pixels, c)));
const flat = (value: number | number[]) => () => value;
const near = (value: number, wanted: number, by: number) => Math.abs(value - wanted) <= by;
const say = (values: number[]) => values.map((v) => v.toFixed(2)).join(", ");

const checks: Record<string, () => string | undefined> = {
  // Reds and blues lie half as dense in RGBG layouts, but white is white. Black is black.
  "LCD Display": () => {
    for (const subpixelLayout of ["STRIPE", "PENTILE", "DIAMOND"]) {
      const options = { subpixelLayout, pixelSize: 12, brightness: 1 };
      const white = means(draw("LCD Display", [96, 96], flat(255), options));
      if (Math.max(...white) > 1.15 * Math.min(...white))
        return `white of ${subpixelLayout} is ${say(white)}`;
      if (Math.max(...means(draw("LCD Display", [48, 48], flat(0), options))) > 0)
        return `black glows in ${subpixelLayout}`;
    }
    return;
  },
  // Cells of 5.7 × 7.5 pixels: gaps in one direction only would make stripes of a black area.
  "Nokia LCD": () => {
    const at = draw("Nokia LCD", [480, 360], flat(0));
    return at.some((v, i) => v !== at[i % 4]) ? "a black area has stripes" : undefined;
  },
  // The sensor adds at least half of 4P - N - S - E - W, so a step of 20 becomes one of 40 at its
  // edge. From 100 to 120, that passes a threshold on the dark side and none further away.
  "Gameboy Camera": () => {
    const options = { sensorNoise: 0, contrast: 1, ditherStrength: 0, resolution: 128 };
    const step: Picture = (x) => (x < 64 ? 120 : 150);
    const at = draw("Gameboy Camera", [128, 112], step, options);
    const green = (x: number) => at[4 * (50 * 128 + x) + 1];
    if (green(20) !== green(100)) return "the two sides differ far from the edge";
    return green(63) < green(20) ? undefined : "no dark line along the edge";
  },
  // 74 and 19 L* are a contrast of 16. Each dot shows one color, and the others leak through.
  "E-ink": () => {
    const plain = { mode: "GRAYSCALE", texture: 0, ghosting: 0 };
    const [white, black] = [255, 0].map((v) =>
      mean(means(draw("E-ink", [24, 24], flat(v), plain))),
    );
    if (!near(white / black, 16, 2)) return `contrast of ${white / black}`;
    const color = { ...plain, mode: "COLOR" };
    const page = means(draw("E-ink", [24, 24], flat(255), color));
    if (page[1] > 0.75 * white) return `white is ${say(page)} under the filter`;
    const red = means(draw("E-ink", [24, 24], flat([255, 0, 0]), color));
    if (red[0] < 1.5 * red[1] || red[0] > 4 * red[1]) return `red is ${say(red)}`;
    // Dots that are not driven again keep the trace of the last page.
    const size = 8 * 8 * 4;
    const shown = new Uint8ClampedArray(size).fill(200);
    const before = new Uint8ClampedArray(size).fill(255);
    const at = draw("E-ink", [8, 8], flat(255), {
      mode: "GRAYSCALE",
      texture: 0,
      _prevInput: before,
      _prevOutput: shown,
    });
    return near(at[0], 230 - 0.075 * 255, 12) && at[0] < 220 ? undefined : `trace became ${at[0]}`;
  },
  // Two turns of the wheel show a bar twice, and a white segment outshines a pure color.
  "DLP Color Wheel": () => {
    const options = { bitplaneSparkle: 0, lensSoftness: 0, motionX: 24, motionY: 0 };
    const edge: Picture = (x) => (x >= 48 ? 255 : 0);
    const at = draw("DLP Color Wheel", [96, 4], edge, { ...options, colorCycles: 2 });
    const half = Array.from({ length: 96 }, (_, x) => light(at[4 * (2 * 96 + x) + 1]));
    const steps = half.filter((v) => near(v, 0.5, 0.03)).length;
    if (steps !== 12) return `${steps} pixels have half of the green`;
    const white = means(draw("DLP Color Wheel", [9, 9], flat(255), { ...options, wheel: "RGBW" }));
    const red = means(
      draw("DLP Color Wheel", [9, 9], flat([255, 0, 0]), { ...options, wheel: "RGBW" }),
    );
    return near(red[0] / white[0], 0.5, 0.05) ? undefined : `red is ${red[0] / white[0]} of white`;
  },
  // The square panel stands in front of the picture and does not squeeze it.
  "PLATO Plasma": () => {
    const disc: Picture = (x, y) => (Math.hypot(x - 119.5, y - 79.5) < 50 ? 255 : 0);
    const at = draw("PLATO Plasma", [240, 160], disc);
    const lit = (x: number, y: number) => +(at[4 * (y * 240 + x)] > 120);
    let [wide, high] = [0, 0];
    for (let x = 0; x < 240; x++) wide += lit(x, 80);
    for (let y = 0; y < 160; y++) high += lit(120, y);
    return near(wide, 100, 3) && near(high, 100, 3) ? undefined : `a disc is ${wide} × ${high}`;
  },
  // Goodman: one pattern has a contrast of 1, and half its correlation is one grain wide.
  "Laser Speckle Projector": () => {
    const n = 192;
    const at = draw("Laser Speckle Projector", [n, n], flat(100), {
      coherence: 1,
      diversity: 1,
      grain: 8,
      scanStrength: 0,
      bloom: 0,
      motion: 0,
    });
    const field = lightOf(at, 1);
    const middle = mean(field);
    const spread = mean(field.map((v) => (v - middle) ** 2));
    if (!near(Math.sqrt(spread) / middle, 0.92, 0.08))
      return `contrast of ${Math.sqrt(spread) / middle}`;
    const alike = (step: number) => {
      const pairs: number[] = [];
      for (let y = 0; y < n; y++)
        for (let x = 0; x < n - step; x++)
          pairs.push((field[y * n + x] - middle) * (field[y * n + x + step] - middle));
      return mean(pairs) / spread;
    };
    return alike(2) > 0.5 && alike(6) < 0.5 ? undefined : `grain ${say([alike(2), alike(6)])}`;
  },
  // A lens spreads one column over its width.
  Lenticular: () => {
    const options = { stripWidth: 12, lensStrength: 0 };
    const at = draw("Lenticular", [96, 4], (x) => x * 2, options);
    for (let x = 0; x < 96; x++)
      if (at[4 * x] !== at[4 * (x - (x % 12))]) return `a lens changes at ${x}`;
    return at[0] < at[4 * 90] ? undefined : "all lenses show the same";
  },
  // Dots of a quarter of the ink cover a quarter of the paper.
  "Moiré / Aliasing": () => {
    // Without color, coverage weighs 0.22, 0.28, 0.12 and 0.38 for the four inks.
    const at = draw("Moiré / Aliasing", [192, 192], flat([191, 255, 255]), {
      pattern: "PRINT",
      chroma: 0,
      strength: 1,
      cellSize: 1.5,
      sourcePitch: 16,
      opticalBlur: 0,
      angle: 0,
      drift: 0,
    });
    const paper = 0.94 * 255;
    let green = 0;
    for (let i = 1; i < at.length; i += 4) green += at[i];
    const covered = (paper - green / (192 * 192)) / (paper - 0.04 * 255) / 0.22;
    return near(covered, 0.25, 0.03) ? undefined : `a quarter covered ${covered}`;
  },
  // The drum passes all 16 cards in order, so equal cards turn through equal letters.
  "Split-Flap Board": () => {
    const options = { flaps: "LETTERS", size: 24, flips: 1 };
    const seen = new Set<string>();
    for (let frame = 0; frame < 63; frame++) {
      const at = draw("Split-Flap Board", [24, 36], flat(0), { ...options, _frameIndex: frame });
      // The lower half always holds a whole card or a falling one. Count its full block.
      let bright = 0;
      for (let y = 20; y < 30; y++)
        for (let x = 6; x < 18; x++) bright += +(at[4 * (y * 24 + x)] > 130);
      seen.add(bright > 110 ? "block" : bright ? "letter" : "empty");
    }
    return seen.has("block") ? undefined : `never passed the full card: ${[...seen]}`;
  },
  // A disc is seen from one side or the other, never as a mix of both.
  "Flip-Dot Display": () => {
    const options = {
      onColor: [255, 0, 0],
      offColor: [0, 0, 255],
      specular: 0,
      jitter: 0,
      hysteresis: 0,
      maxFlipRate: 1,
      responseFrames: 5,
      _isAnimating: true,
      _chainIndex: 15,
      _chainEntryId: "panels-flip",
    };
    let isRed = false;
    for (let frame = 0; frame < 6; frame++) {
      const at = draw("Flip-Dot Display", [10, 10], flat(255), { ...options, _frameIndex: frame });
      const [red, , blue] = at.slice(4 * 55, 4 * 55 + 3);
      if (red > 20 && blue > 20) return `mixed ${red} red and ${blue} blue`;
      isRed ||= red > 200;
    }
    return isRed ? undefined : "never turned";
  },
};

export async function runPanelsDeviceContracts(): Promise<CheckResult> {
  const failures: string[] = [];
  for (const [name, check] of Object.entries(checks)) {
    try {
      const failure = check();
      if (failure) failures.push(`${name}: ${failure}`);
    } catch (error) {
      failures.push(`${name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return failures.length ? { ok: false, reason: failures.join("; ") } : { ok: true };
}
