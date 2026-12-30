import { filterIndex, filterList } from "@gyng/ditherer-filters";
import { canvasPixels } from "../fixtures";
import type { CheckResult } from "../types";

type Picture = (x: number, y: number) => number | number[];
type Step = { picture: Picture; frame?: number; options?: Record<string, unknown> };

const near = (value: number, wanted: number, by = 1) => Math.abs(value - wanted) <= by;
const named = (name: string) => {
  const found =
    filterIndex[name] ?? filterList.find(({ displayName }) => displayName === name)?.filter;
  if (!found) throw Error(`${name} is missing`);
  return found;
};

/** Draws frames in order, with the history that the runtime keeps. Reads one channel of each. */
function play(
  name: string,
  [width, height]: [number, number],
  steps: Step[],
  options: Record<string, unknown> = {},
) {
  const filter = named(name);
  let last: Record<string, unknown> = {};
  let average: Float32Array | undefined;
  return steps.map(({ picture, frame, options: own }, step) => {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const image = new ImageData(width, height);
    for (let i = 0; i < width * height; i++) {
      const color = picture(i % width, Math.floor(i / width));
      image.data.set(typeof color === "number" ? [color, color, color, 255] : color, i * 4);
    }
    canvas.getContext("2d", { willReadFrequently: true })!.putImageData(image, 0, 0);
    const out = canvasPixels(
      filter.func(canvas, {
        ...filter.defaults,
        ...options,
        ...own,
        ...last,
        _ema: average ?? null,
        _frameIndex: frame ?? step,
        _isAnimating: true,
        _webglAcceleration: true,
        _chainEntryId: "known " + name,
      }) as HTMLCanvasElement,
    );
    if (!out || out.length !== image.data.length) throw Error(`${name} readback failed`);
    last = { _prevInput: image.data, _prevOutput: out };
    average = average
      ? average.map((v, i) => 0.9 * v + 0.1 * image.data[i])
      : new Float32Array(image.data);
    return (x: number, y: number, channel = 0) => out[4 * (y * width + x) + channel];
  });
}
/** Every pixel of a frame has its number times ten, so a pixel tells which moment it shows. */
const clock = (count: number): Step[] =>
  Array.from({ length: count }, (_, i) => ({ picture: () => i * 10 }));
const every = (count: number, check: (i: number) => boolean) =>
  Array.from({ length: count }, (_, i) => i).every(check);

const CASES: Record<string, () => boolean> = {
  // A change of 60 raises the surface by 60 * 0.35, and its left edge faces the light.
  "Motion Relief": () => {
    const steps = [
      { picture: () => 100 },
      { picture: (x: number) => (x > 6 && x < 14 ? 160 : 100) },
    ];
    const at = (options: object) =>
      play("Motion Relief", [21, 9], steps, {
        source: "PREVIOUS_FRAME",
        lightAngle: 0,
        ...options,
      });
    const [still, moved] = at({});
    const inverted = at({ invert: true })[1];
    return (
      near(still(10, 4), 0.35 * 100 + 0.65 * 127.5) &&
      near(moved(10, 4), 0.35 * 160 + 0.65 * (127.5 + 21)) &&
      moved(7, 4) > 210 &&
      inverted(7, 4) < 60
    );
  },
  // The last frame may be only 4 levels outside of a flat neighborhood of 200. A still picture
  // comes out exactly in the end, and a flicker of one level does not come through.
  "Temporal AA": () => {
    const size: [number, number] = [9, 7];
    const jump = play("Temporal AA", size, [{ picture: () => 100 }, { picture: () => 200 }])[1];
    const checks = (phase: number) => (x: number, y: number) => ((x + y + phase) % 2 ? 200 : 40);
    const still = Array.from({ length: 160 }, (_, i) => ({ picture: checks(i ? 1 : 0) }));
    const at = play("Temporal AA", size, still, { blend: 0.95 })[159];
    const flicker = Array.from({ length: 12 }, (_, i) => ({ picture: () => 100 + (i % 2) }));
    const seen = play("Temporal AA", size, flicker).map((out) => out(4, 3));
    return (
      near(jump(4, 3), 196.6) &&
      every(63, (i) => at(i % 9, Math.floor(i / 9)) === checks(1)(i % 9, Math.floor(i / 9))) &&
      new Set(seen).size === 1
    );
  },
  // (60 - 15) * 3, and then a fifth less in each frame.
  "Temporal Edge": () => {
    const steps = [100, 160, 160, 160].map((v) => ({ picture: () => v }));
    const out = play("Temporal Edge", [5, 3], steps, { decayRate: 0.2 });
    return out.map((at) => at(2, 1)).join() === "0,135,108,86";
  },
  // A dot goes out from the center by the zoom and round it by the turn, without a shear.
  "Video feedback": () => {
    const dot = (x: number, y: number) => (Math.hypot(x - 90, y - 30) < 4 ? 255 : 0);
    const options = { zoom: 1.1, rotation: 10, offsetX: 0.05, colorShift: 0 };
    const at = play(
      "Video feedback",
      [121, 81],
      [{ picture: dot }, { picture: () => 0 }],
      options,
    )[1];
    let sum = 0;
    let sumX = 0;
    let sumY = 0;
    for (let y = 0; y < 81; y++)
      for (let x = 0; x < 121; x++) {
        sum += at(x, y);
        sumX += x * at(x, y);
        sumY += y * at(x, y);
      }
    const turn = (-10 * Math.PI) / 180;
    const x = 60 + 1.1 * (30 * Math.cos(turn) + 10 * Math.sin(turn)) + 0.05 * 121;
    const y = 40 + 1.1 * (30 * Math.sin(turn) - 10 * Math.cos(turn));
    // The last frame turns by 30 degrees, from red toward magenta, and gray stays gray.
    const hue = (color: number[], colorShift: number) => {
      const steps = [{ picture: () => color }, { picture: () => [0, 0, 0, 255] }];
      const out = play("Video feedback", [21, 15], steps, { colorShift, mix: 0.95 })[1];
      return [0, 1, 2].map((channel) => out(10, 7, channel) / 0.95);
    };
    const same = (color: number[], wanted: number[]) =>
      color.every((value, i) => near(value, wanted[i], 1));
    return (
      near(sumX / sum, x, 0.1) &&
      near(sumY / sum, y, 0.1) &&
      same(hue([200, 0, 0, 255], 30), [200, 0, 100]) &&
      same(hue([40, 200, 100, 255], 30), [60, 200, 40]) &&
      same(hue([200, 40, 100, 255], 0), [200, 40, 100]) &&
      same(hue([90, 90, 90, 255], 30), [90, 90, 90])
    );
  },
  "Slit scan": () =>
    [false, true].every((reverse) => {
      const options = { depth: 5, direction: "VERTICAL", scanLine: "LEFT", reverse };
      const at = play("Slit scan", [7, 13], clock(8), options)[7];
      return every(13, (y) => at(3, y) === 70 - 10 * Math.round((reverse ? 12 - y : y) / 3));
    }),
  // Each name says which end of the history a bright pixel shows, here of 5 moments.
  "Time-warp Displacement": () => {
    const direction = named("Time-warp Displacement").optionTypes?.direction as {
      options: { name: string; value: string }[];
    };
    const steps = Array.from({ length: 8 }, (_, i) => ({
      picture: (x: number) => (x < 4 ? i * 2 : 255 - i * 2),
    }));
    return direction.options.every(({ name, value }) => {
      const at = play("Time-warp Displacement", [9, 7], steps, { depth: 5, direction: value })[7];
      const [dark, bright] = [7 - at(1, 3) / 2, 7 - (255 - at(7, 3)) / 2];
      return name === "Bright = oldest"
        ? dark === 0 && bright === 4
        : name === "Bright = recent" && dark === 4 && bright === 0;
    });
  },
  // What is frozen keeps an earlier frame whole, and drawing a frame again changes nothing.
  "Freeze frame glitch": () => {
    const options = { blockSize: 8, freezeChance: 0.4, thawRate: 0.2 };
    const steps = [0, 1, 2, 3, 3].map((frame) => ({ frame, picture: () => 40 + frame * 50 }));
    const out = play("Freeze frame glitch", [83, 45], steps, options);
    let held = 0;
    const whole = every(83 * 45, (i) => {
      const x = i % 83;
      const y = Math.floor(i / 83);
      const value = out[3](x, y);
      held += Number(value !== 190);
      return (
        [40, 90, 140, 190].includes(value) &&
        value === out[3](x - (x % 8), y - (y % 8)) &&
        value === out[4](x, y)
      );
    });
    return whole && held > 0;
  },
  // The stream recovers with a whole picture after 48 steps, 34 frames from the start.
  "Macroblock Smear": () => {
    const picture = (x: number) => 40 + Math.floor(x / 2);
    const options = { damage: 1, ringing: 0, color: 0 };
    const moved = (frame: number, own: object) => {
      const at = play("Macroblock Smear", [320, 64], [{ picture, frame }], {
        ...options,
        ...own,
      })[0];
      let sum = 0;
      for (let i = 0; i < 320 * 64; i++)
        sum += Math.abs(at(i % 320, Math.floor(i / 320)) - picture(i % 320));
      return sum / (320 * 64);
    };
    const early = moved(0, {});
    return (
      early > 3 &&
      moved(30, {}) > early * 1.3 &&
      moved(34, {}) < 1 &&
      moved(30, { damage: 0 }) === 0 &&
      moved(30, { drag: 0 }) < 1
    );
  },
  // The eye multiplies what is there now. Black stays black, and on gray red leaves a cyan ghost.
  "After-image": () => {
    const [black, gray] = [0, 128].map((v) => {
      const steps = [{ picture: () => [140, 0, 0, 255] }, { picture: () => v }];
      return play("After-image", [5, 3], steps)[1];
    });
    // ((0.216 + 0.1) / (0.262 + 0.1)) ** 0.6 is 0.92 for red, and the others reach the limit of 1.8.
    return black(2, 1) === 0 && near(gray(2, 1), 123) && near(gray(2, 1, 1), 167);
  },
  // 0.18 is 45.9 levels, and a stripe is as wide as it is set to.
  "Camera Monitor": () => {
    const focus = (step: number) =>
      play("Camera Monitor", [21, 9], [{ picture: (x) => (x < 10 ? 60 : 60 + step) }], {
        mode: "FOCUS",
        overlayOpacity: 1,
      })[0];
    const zebra = play("Camera Monitor", [21, 9], [{ picture: () => 240 }], {
      mode: "ZEBRAS",
      stripeWidth: 5,
      overlayOpacity: 1,
    })[0];
    const dark = every(10, (x) => zebra(x, 4) < 60 !== zebra(x + 5, 4) < 60);
    return dark && focus(44)(10, 4) === 104 && focus(48)(9, 4) === 32 && focus(48)(7, 4) === 60;
  },
  // The top is read first, so it sees most of a flash a frame later. Light adds up linearly.
  "Rolling Shutter": () => {
    const steps = [0, 255, 0].map((v) => ({ picture: () => v }));
    const options = { readout: 0.8, wobble: 0, exposureBlend: 0 };
    const [, flash, after] = play("Rolling Shutter", [41, 21], steps, { ...options, skew: 0 });
    const line = play("Rolling Shutter", [41, 21], [{ picture: (x) => (x === 20 ? 255 : 0) }], {
      ...options,
      skew: 21,
    })[0];
    return every(21, (y) => {
      const late = 0.8 * (1 - (y + 0.5) / 21);
      const screen = (v: number) =>
        255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
      return (
        near(flash(20, y), screen(1 - late), 2) &&
        near(after(20, y), screen(late), 2) &&
        line(10 + y, y) === 255
      );
    });
  },
  // An outline is where the edge is, also far from the center, where a stretch would show.
  "Vector Display": () =>
    [60, 540].every((edge) => {
      const options = { detail: 60, levels: 1, straightness: 0, shortest: 0, wobble: 0 };
      const at = play("Vector Display", [600, 90], [{ picture: (x) => (x < edge ? 0 : 255) }], {
        ...options,
        glow: 0,
        corners: 0,
      })[0];
      let sum = 0;
      let sumX = 0;
      for (let x = 0; x < 600; x++) {
        sum += at(x, 45);
        sumX += (x + 0.5) * at(x, 45);
      }
      return near(sumX / sum, edge, 0.5) && at(edge, 0) + at(edge - 1, 0) > 100;
    }),
  // Red at 75%, by Rec. 709: Cr = 0.375 and Cb = -0.086, of 0.62 at the rim.
  "Vectorscope (Black Glass)": () => {
    const options = { reflection: 0, readouts: false };
    const show = (color: number[]) =>
      play("Vectorscope (Black Glass)", [300, 300], [{ picture: () => color }], options)[0];
    const [red, black] = [show([191, 0, 0, 255]), show([0, 0, 0, 255])];
    const radius = 300 * 0.36;
    const x = 150 - (0.0858 / 0.62) * radius;
    const y = 156 - (0.3745 / 0.62) * radius;
    const light = (px: number, py: number) => Math.max(0, red(px, py) - black(px, py));
    let sum = 0;
    let sumX = 0;
    let sumY = 0;
    for (let py = Math.round(y) - 4; py < y + 4; py++)
      for (let px = Math.round(x) - 4; px < x + 4; px++) {
        sum += light(px, py);
        sumX += (px + 0.5) * light(px, py);
        sumY += (py + 0.5) * light(px, py);
      }
    // One cell of the trace.
    return sum > 300 && near(sumX / sum, x) && near(sumY / sum, y);
  },
  // Exposures of frames 6, 4 and 2. A cutout stays one, without a black background.
  Chronophotography: () => {
    const spots = Array.from({ length: 8 }, (_, i) => ({
      picture: (x: number) => (x === i ? [200, 100, 50, 255] : [0, 0, 0, 0]),
    }));
    const options = { exposures: 3, interval: 2 };
    const at = play("Chronophotography", [9, 5], spots, options)[7];
    const mean = play("Chronophotography", [9, 5], clock(8), {
      ...options,
      blendMode: "AVERAGE",
      fadeMode: "TAIL",
    })[7];
    return (
      every(9, (x) => at(x, 2, 3) === ([2, 4, 6].includes(x) ? 255 : 0)) &&
      at(4, 2) === 200 &&
      near(mean(4, 2), (60 * 3 + 40 * 2 + 20) / 6)
    );
  },
  // The key of frame 4 is held at 0.8, less 0.45 of it over the interval.
  "Keyframe Smear": () => {
    const out = play("Keyframe Smear", [5, 3], clock(8), { keyframeInterval: 4, smear: 0.8 });
    const weight = 0.8 * (1 - (3 / 4) * 0.45);
    return out[4](2, 1) === 40 && near(out[7](2, 1), 70 - 30 * weight);
  },
  // All seven bands are there when they do not divide the height.
  "POV Bands": () => {
    const at = play("POV Bands", [5, 23], clock(9), { bands: 7, framesPerBand: 1 })[8];
    return every(23, (y) => at(2, y) === 80 - 10 * Math.floor((y * 7) / 23));
  },
  Strobe: () => {
    const lit = [0, 0.29, 0.31, 1.9, 2.1].map((_beats) =>
      play("Strobe", [5, 3], [{ picture: () => 100 }], { amount: 0.4, _beats })[0](2, 1),
    );
    return lit.join() === "162,162,100,100,162";
  },
  // Motion of two pixels carries the trail along, and the last levels of a trail go out.
  "Optical Flow Trails": () => {
    const wave = (x: number, y: number) => Math.round(128 + 90 * Math.sin(x / 4) * Math.cos(y / 5));
    const steps = [{ picture: wave }, { picture: (x: number, y: number) => wave(x - 2, y) }];
    const error = (travel: number) => {
      const at = play("Optical Flow Trails", [64, 48], steps, {
        travel,
        retention: 100,
        sensitivity: 100,
      })[1];
      let sum = 0;
      for (let y = 8; y < 40; y++)
        for (let x = 8; x < 56; x++) sum += Math.abs(at(x, y) - wave(x - 2, y));
      return sum;
    };
    const flash = Array.from({ length: 40 }, (_, i) => ({ picture: () => (i ? 0 : 30) }));
    const fades = ["flow", "brush"].every(
      (mode) => play("Optical Flow Trails", [5, 3], flash, { mode, retention: 98 })[39](2, 1) === 0,
    );
    const held = play("Optical Flow Trails", [5, 3], flash.slice(0, 9), { retention: 100 });
    return error(1) < error(0) / 3 && fades && held[8](2, 1) === held[2](2, 1);
  },
};

/** What filters that work with earlier frames and scopes show, worked out by hand. */
export async function runMotionContracts(): Promise<CheckResult> {
  const wrong = Object.entries(CASES).flatMap(([name, check]) => {
    try {
      return check() ? [] : [name];
    } catch (error) {
      return [`${name} (${String(error)})`];
    }
  });
  return wrong.length
    ? { ok: false, reason: `Known motion answers differ: ${wrong.join(", ")}` }
    : { ok: true };
}
