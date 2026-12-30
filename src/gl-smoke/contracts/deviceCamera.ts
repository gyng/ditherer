import { filterIndex } from "@gyng/ditherer-filters";
import { canvasPixels } from "../fixtures";
import type { CheckResult } from "../types";

type Picture = (x: number, y: number) => number | number[];
type Pixel = (x: number, y: number, channel?: number) => number;

/** Draws frames in order, with the history that the runtime keeps. */
function play(
  name: string,
  [width, height]: [number, number],
  pictures: Picture[],
  options: Record<string, unknown> = {},
): Pixel[] {
  const filter = filterIndex[name];
  if (!filter) throw Error("missing from the registry");
  let history: Record<string, unknown> = {};
  return pictures.map((picture, frame) => {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const image = new ImageData(width, height);
    for (let i = 0; i < width * height; i++) {
      const color = picture(i % width, Math.floor(i / width));
      const rgb = typeof color === "number" ? [color, color, color] : color;
      image.data.set([...rgb, 255], i * 4);
    }
    canvas.getContext("2d", { willReadFrequently: true })!.putImageData(image, 0, 0);
    const out = canvasPixels(
      filter.func(canvas, {
        ...filter.defaults,
        ...options,
        ...history,
        _frameIndex: frame,
        _webglAcceleration: true,
        _chainEntryId: `camera ${name}`,
      }) as HTMLCanvasElement,
    );
    if (!out || out.length !== image.data.length) throw Error("readback failed");
    // The average of what was there so far stands in for that of the runtime.
    history = { _prevInput: image.data, _prevOutput: out, _ema: Float32Array.from(image.data) };
    return (x, y, channel = 1) => out[4 * (y * width + x) + channel];
  });
}
const draw = (
  name: string,
  size: [number, number],
  picture: Picture,
  options?: Record<string, unknown>,
) => play(name, size, [picture], options)[0];
const near = (value: number, wanted: number, by = 2) => Math.abs(value - wanted) <= by;
const flat = (value: number | number[]) => () => value;
const lamp =
  (color: number | number[], around = 16, x0 = 60, y0 = 40, radius = 4): Picture =>
  (x, y) =>
    (x - x0) ** 2 + (y - y0) ** 2 <= radius * radius ? color : around;
const linear = (byte: number) =>
  byte <= 10.31475 ? byte / 255 / 12.92 : ((byte / 255 + 0.055) / 1.055) ** 2.4;
/** How much a flat picture varies. */
const spread = (at: Pixel, width: number, height: number) => {
  let sum = 0;
  let squares = 0;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const v = at(x, y);
      sum += v;
      squares += v * v;
    }
  const n = width * height;
  return Math.sqrt(Math.max(0, squares / n - (sum / n) ** 2));
};

const checks: Record<string, () => string | undefined> = {
  // Every charge packet passes the light, so the streak is as strong above it as below.
  "CCD Charge Smear": () => {
    const at = draw("CCD Charge Smear", [120, 90], lamp(255));
    const streak = [2, 20, 70, 87].map((y) => at(60, y));
    if (Math.min(...streak) < 30 || Math.max(...streak) - Math.min(...streak) > 1)
      return `the streak is ${streak}`;
    if (!near(at(40, 40), 16, 1)) return "another column has light too";
    return;
  },
  // The lens is darkest in the corners alike, wherever the flash points.
  "Digicam Flash": () => {
    const off = { flashPower: 0, edgeBurn: 1, ambient: 1 };
    const at = draw("Digicam Flash", [120, 90], flat(128), off);
    const corners = [at(0, 0), at(119, 0), at(0, 89), at(119, 89)];
    return Math.max(...corners) - Math.min(...corners) > 1 ? `corners are ${corners}` : undefined;
  },
  // The second field has moved as a whole. White is white.
  "Mavica FD7": () => {
    const at = draw("Mavica FD7", [160, 120], (x) => (x < 80 ? 40 : 190), {
      captureMode: "FRAME",
      quality: "FINE",
    });
    const edge = (y: number) => {
      let x = 60;
      while (x < 100 && at(x, y) < 115) x++;
      return x;
    };
    const rows = Array.from({ length: 30 }, (_, i) => edge(31 + 2 * i));
    if (Math.max(...rows) - Math.min(...rows) > 1) return `a field is torn at ${rows}`;
    const white = draw("Mavica FD7", [64, 48], flat(255))(32, 24);
    return white < 250 ? `white is ${white}` : undefined;
  },
  // A bar on the way slants: it is one bar in each line, and the top shows an earlier moment.
  "Rolling Shutter": () => {
    const bar =
      (from: number): Picture =>
      (x, y) =>
        x >= from && x < from + 20 ? 230 : 20 + ((x * 7 + y * 3) % 9);
    const options = { skew: 0, wobble: 0, readout: 1, exposureBlend: 0 };
    const at = play("Rolling Shutter", [120, 90], [bar(40), bar(52)], options)[1];
    for (const y of [4, 45, 85]) {
      const lit = Array.from({ length: 120 }, (_, x) => x).filter((x) => at(x, y) > 125);
      const start = 40 + (12 * (y + 0.5)) / 90;
      if (!near(lit[0], start, 1.5) || !near(lit.length, 20, 1))
        return `line ${y} has ${lit.length} pixels from ${lit[0]}`;
    }
    return;
  },
  // On paper around the hole, upright lines stay straight and level ones bow.
  "Pinhole Camera": () => {
    const options = { blur: 0, bend: 1, leak: 0, vignette: 0 };
    const line = (at: (i: number) => number, length: number) => {
      let best = 0;
      for (let i = 0; i < length; i++) if (at(i) > at(best)) best = i;
      return best;
    };
    const up = draw(
      "Pinhole Camera",
      [160, 120],
      (x) => (Math.abs(x - 130) < 2 ? 255 : 0),
      options,
    );
    const level = draw(
      "Pinhole Camera",
      [160, 120],
      (_, y) => (Math.abs(y - 25) < 2 ? 255 : 0),
      options,
    );
    const places = [15, 60, 105].map((y) => line((x) => up(x, y), 160));
    if (Math.max(...places) - Math.min(...places) > 1) return `an upright line is at ${places}`;
    const [side, middle] = [8, 80].map((x) => line((y) => level(x, y), 120));
    return side - middle < 2 ? `a level line is at ${side} and ${middle}` : undefined;
  },
  // Leaves reflect several times more infrared than green.
  Infrared: () => {
    const at = draw("Infrared", [16, 16], flat([60, 100, 40]));
    const ratio = linear(at(8, 8, 0)) / linear(100);
    return ratio < 2.5 ? `leaves reflect ${ratio} times the green` : undefined;
  },
  // P43 is a yellowish green, and the tube amplifies light rather than the numbers of a file.
  "Night vision": () => {
    const options = { grain: 0, vignette: 0, bloomStrength: 0, gain: 1 };
    const tube = (v: number) => draw("Night vision", [16, 16], flat(v), options);
    const at = tube(128);
    if (!near(at(8, 8, 0) / at(8, 8, 1), 131 / 255, 0.03)) return "the green is not of P43";
    const wanted = (1 - Math.exp(-linear(128))) / (1 - Math.exp(-linear(64)));
    const got = linear(at(8, 8)) / linear(tube(64)(8, 8));
    return near(got / wanted, 1, 0.08) ? undefined : `${got} times the light, not ${wanted}`;
  },
  // The screen fills the gaps between detectors.
  "Thermal camera": () => {
    const options = { sensorWidth: 16, noiseAmount: 0, fixedPatternNoise: 0, crosshair: false };
    const at = draw("Thermal camera", [128, 32], (x) => 64 + x, options);
    let steps = 0;
    for (let x = 1; x < 128; x++)
      if ([0, 1, 2].some((c) => at(x, 16, c) !== at(x - 1, 16, c))) steps++;
    return steps < 50 ? `${steps} steps over 16 detectors` : undefined;
  },
  // Grain is density, so black stays black and light middle tones vary the most.
  "Film Grain": () => {
    const [black, dark, middle, light] = [0, 30, 170, 240].map((v) =>
      spread(draw("Film Grain", [64, 64], flat(v)), 64, 64),
    );
    return black > 0.05 || dark > middle * 0.6 || light > middle * 0.9
      ? `grain is ${[black, dark, middle, light].map((v) => v.toFixed(2))}`
      : undefined;
  },
  // The lens darkens before the film adds its own haze, so black is equal all over.
  Polaroid: () => {
    const at = draw("Polaroid", [120, 90], flat(0), { grain: 0, vignette: 1 });
    return near(at(1, 1), at(60, 45), 1)
      ? undefined
      : `black is ${at(1, 1)} in the corner and ${at(60, 45)} in the middle`;
  },
  // Dirt in the projector scratches meters of film at one place.
  "Projection film": () => {
    const none = { dustAmount: 0, grain: 0, gateWeave: 0, flicker: 0, bloom: 0, vignette: 0 };
    const frames = play("Projection film", [160, 120], Array(4).fill(flat(100)), {
      ...none,
      scratchAmount: 1,
    });
    const places = frames.map((at) => {
      const usual = at(0, 0);
      return Array.from({ length: 160 }, (_, x) => x).filter((x) =>
        [10, 40, 70, 100].some((y) => Math.abs(at(x, y) - usual) > 8),
      );
    });
    if (!places[0].length) return "there is no scratch";
    const stays = places.every((row) => row.some((x) => Math.abs(x - places[0][0]) <= 2));
    return stays ? undefined : `scratches are at ${places.map((row) => row[0])}`;
  },
  // Equal amounts of the three dyes make the gray of the print, which is only a little warm.
  Technicolor: () => {
    const at = draw("Technicolor", [16, 16], flat(128), { grain: 0, shift: 0 });
    const [r, g, b] = [0, 1, 2].map((c) => at(8, 8, c));
    return Math.max(r, g, b) - Math.min(r, g, b) > 8 ? `gray is ${r}, ${g}, ${b}` : undefined;
  },
  // Silver salts see blue best. These two have the same luminance.
  Daguerreotype: () => {
    const options = { softFocus: 0, metallic: 0, plateAge: 0, vignette: 0 };
    const tone = (color: number[]) => draw("Daguerreotype", [32, 32], flat(color), options)(16, 16);
    const [red, blue] = [tone([190, 40, 30]), tone([30, 85, 200])];
    return blue - red < 25 ? `blue is ${blue} and red ${red}` : undefined;
  },
  // The eye has turned its gain down for what it saw. It cannot see light that is not there.
  "After-Image": () => {
    const after = (from: number[], to: number) =>
      play("After-Image", [16, 16], [flat(from), flat(to)])[1];
    const black = after([255, 0, 0], 0);
    if ([0, 1, 2].some((c) => black(8, 8, c) > 1)) return "black shines";
    const gray = after([220, 30, 30], 128);
    if (gray(8, 8, 1) - gray(8, 8, 0) < 20) return "red leaves no cyan on gray";
    return after([255, 255, 255], 128)(8, 8) < 118 ? undefined : "white leaves nothing dark";
  },
  // The red layer answers to red light only.
  Halation: () => {
    const [red, green] = [
      [255, 0, 0],
      [0, 255, 0],
    ].map((color) => draw("Halation", [120, 80], lamp(color))(68, 40, 0));
    return red < 24 || green > 18 ? `red at ${red} by a red lamp, ${green} by a green` : undefined;
  },
  // Out of focus, light is spread as light and evenly over the opening.
  Bokeh: () => {
    const options = { intensity: 0, radius: 8 };
    const mixed = draw("Bokeh", [64, 64], (x, y) => ((x + y) & 1 ? 255 : 0), options)(32, 32);
    if (!near(mixed, 188, 4)) return `half black, half white is ${mixed}`;
    const at = draw("Bokeh", [80, 80], lamp(200, 0, 40, 40, 2), options);
    const [middle, edge] = [linear(at(40, 40)), linear(at(45, 40))];
    return edge < middle * 0.85 ? `the disc falls from ${middle} to ${edge}` : undefined;
  },
};

export async function runCameraDeviceContracts(): Promise<CheckResult> {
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
