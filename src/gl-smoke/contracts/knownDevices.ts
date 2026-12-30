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
const near = (value: number, wanted: number, by = 1) => Math.abs(value - wanted) <= by;
const count = (n: number) => Array.from({ length: n }, (_, i) => i);
const total = (values: number[]) => values.reduce((sum, v) => sum + v, 0);
/** The mean of `of` over a box. */
const over = (x0: number, x1: number, y0: number, y1: number, of: Pixel) => {
  let sum = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) sum += of(x, y);
  return sum / ((x1 - x0) * (y1 - y0));
};
/** How strongly a row of numbers repeats after `period`. */
const wave = (line: number[], period: number) =>
  Math.hypot(
    total(line.map((v, i) => v * Math.cos((2 * Math.PI * i) / period))),
    total(line.map((v, i) => v * Math.sin((2 * Math.PI * i) / period))),
  );
const flat = (value: number | number[]) => () => value;
const light = (byte: number) => (byte / 255) ** 2.2;

const checks: Record<string, () => string | undefined> = {
  // Lights hang above the horizon only, and without any the picture stays as it is.
  Aurora: () => {
    const day = { night: 0, stars: 0, behind: 0, surface: "BRIGHTNESS", horizon: 0.5 };
    const at = draw("Aurora", [160, 120], flat(0), { ...day, strength: 2 });
    const [sky, land] = [over(0, 160, 0, 50, at), over(0, 160, 64, 120, at)];
    if (sky < 30 || land > 1) return `${sky} in the sky and ${land} on land`;
    const off = draw("Aurora", [160, 120], (x, y) => [x, y, 80], { ...day, strength: 0 });
    for (let i = 0; i < 120; i++) if (!near(off(i, i), i)) return "changes it without light";
    return;
  },
  // A near place repeats after 100 × (1 − 0.2) pixels, a far one after 100. Crossed eyes swap them.
  Autostereogram: () => {
    for (const crossEyed of [false, true]) {
      const box: Picture = (x) => (x >= 200 && x < 300 ? 255 : 0);
      const at = draw("Autostereogram", [400, 4], box, { smooth: 0, dot: 1, crossEyed });
      // Each pair of dots belongs to the place halfway between them.
      for (const [from, to, isNear] of [
        [100, 250, false],
        [250, 350, true],
        [350, 400, false],
      ] as const) {
        const step = isNear !== crossEyed ? 80 : 100;
        for (let x = from; x < to; x++)
          if (at(x, 2) !== at(x - step, 2)) return `no repeat after ${step} at ${x}`;
      }
    }
    return;
  },
  // Sand lies where cos nx cos my = cos mx cos ny. The bounds leave room for the chance of grains.
  "Chladni Plate": () => {
    const [w, h] = [240, 160];
    const at = draw("Chladni Plate", [w, h], flat(90), {
      modeX: 3,
      modeY: 5,
      influence: 0,
      grain: 1,
      sand: [255, 255, 255],
      plate: [0, 0, 0],
    });
    const still: number[] = [];
    const loud: number[] = [];
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const [u, v] = [x + 0.5 - w / 2, y + 0.5 - h / 2].map((d) => Math.PI * (d / w + 0.5));
        const swing = Math.abs(
          Math.cos(3 * u) * Math.cos(5 * v) - Math.cos(5 * u) * Math.cos(3 * v),
        );
        const sand = at(x, y) > 100 ? 1 : 0;
        if (swing < 0.05) still.push(sand);
        if (swing > 0.4) loud.push(sand);
      }
    const [onLines, off] = [still, loud].map((v) => total(v) / v.length);
    return onLines < 0.7 || off > 0.02 ? `${onLines} on the lines, ${off} off them` : undefined;
  },
  // With two inks, the share of white is the brightness. The 8 × 8 pattern has 64 steps.
  "Color E-Paper": () => {
    const options = { grays: 2, color: 0, light: false, dot: 1 };
    for (const value of [64, 128, 192]) {
      const at = draw("Color E-Paper", [48, 48], flat(value), options);
      if (over(0, 48, 0, 48, (x, y) => +(at(x, y) > 60 && at(x, y) < 190))) return "a third ink";
      const white = over(0, 48, 0, 48, (x, y) => +(at(x, y) > 120));
      if (!near(white, value / 255, 1 / 64)) return `${white} white ink for ${value}`;
    }
    return;
  },
  Ferrofluid: () => {
    const at = draw("Ferrofluid", [160, 80], (x) => (x < 80 ? 0 : 255), { tint: 0 });
    const [dark, bright] = [over(8, 64, 8, 72, at), over(96, 152, 8, 72, at)];
    return dark > 60 || bright < 200 ? `${dark} on dark and ${bright} on bright` : undefined;
  },
  // Flames rise above what burns, by at most 0.4 × 120 rows, and never below it.
  Fire: () => {
    const bar: Picture = (x, y) => (x >= 60 && x < 100 && y >= 80 && y < 90 ? 255 : 30);
    const at = draw("Fire", [160, 120], bar, { height: 0.4, sparks: 0, dark: 0 }, 27);
    const above = over(60, 100, 66, 78, at);
    const below = over(60, 100, 94, 118, at);
    const high = over(60, 100, 0, 24, at);
    return above < 80 || below > 45 || high > 45
      ? `${above} above, ${below} below, ${high} high up`
      : undefined;
  },
  // Three parts across and two down fold at 80, 160 and 90. Flat and new, it is the picture.
  "Folded Poster": () => {
    const picture: Picture = (x, y) => [(x * 7 + y * 3) % 250, 90, y];
    const plain = draw("Folded Poster", [240, 180], picture, { depth: 0, wear: 0, age: 0 });
    for (let i = 0; i < 180; i++) if (plain(i, i, 0) !== (i * 10) % 250) return "changes a new one";
    const options = { depth: 0, wear: 1, across: 3, down: 2 };
    const worn = draw("Folded Poster", [240, 180], flat(0), options);
    const columns = count(240).filter(
      (x) => x > 8 && x < 232 && over(x, x + 1, 20, 75, worn) > 120,
    );
    const isWrong = columns.some((x) => !near(x, 80, 4) && !near(x, 160, 4));
    if (isWrong || !columns.includes(80) || !columns.includes(160)) return `folds at ${columns}`;
    return over(100, 140, 88, 92, worn) < 120 ? "no fold at 90" : undefined;
  },
  // What is darker than the threshold is on, and nothing is in between.
  "Handheld LCD": () => {
    const options = { overlay: 0, ghost: 0, depth: 0, gap: 0 };
    for (const [value, threshold, isOn] of [
      [100, 0.45, true],
      [130, 0.45, false],
      [130, 0.6, true],
    ] as const) {
      const at = draw("Handheld LCD", [90, 60], flat(value), { ...options, threshold });
      const mean = over(0, 90, 0, 60, at);
      if (isOn ? mean > 60 : mean < 150) return `${value} against ${threshold} gave ${mean}`;
    }
    return;
  },
  // Scan lines repeat after 10 pixels, and the bright bar climbs 0.22 of the height in 25 frames.
  Hologram: () => {
    const options = { glow: 0, glitch: 0, lines: 10 };
    const [first, second] = [0, 25].map((frame) => {
      const at = draw("Hologram", [40, 240], flat(150), options, frame);
      const rows = count(240).map((y) => over(0, 40, y, y + 1, at));
      // Whole scan lines cancel out.
      const soft = count(230).map((y) => total(rows.slice(y, y + 10)));
      return { rows, top: soft.indexOf(Math.max(...soft)) };
    });
    if (wave(first.rows, 10) < 5 * Math.max(wave(first.rows, 8), wave(first.rows, 5)))
      return "scan lines are not 10 apart";
    const climb = first.top - second.top;
    return near(climb, 0.22 * 240, 6) ? undefined : `the bar climbed ${climb}`;
  },
  // Brightness rises to the right, so its contours and the filings are upright, unless across.
  "Iron Filings": () => {
    for (const across of [false, true]) {
      const at = draw("Iron Filings", [160, 160], (x) => x, { size: 12, length: 2, across });
      const sideways = over(1, 100, 1, 159, (x, y) => (at(x + 1, y) - at(x - 1, y)) ** 2);
      const down = over(1, 100, 1, 159, (x, y) => (at(x, y + 1) - at(x, y - 1)) ** 2);
      if (across ? down < 1.5 * sideways : sideways < 1.5 * down)
        return `wrong way with across ${across}: ${sideways}, ${down}`;
    }
    return;
  },
  // Pieces that fit show the picture, and seams of twice the width hold twice the gold.
  Kintsugi: () => {
    const picture: Picture = (x, y) => [x % 200, 90, y % 200];
    const at = draw("Kintsugi", [300, 200], picture, { shift: 0, width: 0.5 });
    const kept = over(0, 300, 0, 200, (x, y) => +near(at(x, y, 0), x % 200));
    if (kept < 0.8) return `kept ${kept} of the picture`;
    const [thin, wide] = [2, 4].map((width) => {
      const options = { width, jag: 0, gold: [255, 255, 255] };
      const seams = draw("Kintsugi", [300, 200], flat(0), options);
      return over(0, 300, 0, 200, (x, y) => +(seams(x, y) > 60));
    });
    return near(wide / thin, 2, 0.3) ? undefined : `twice the width gave ${wide / thin}`;
  },
  // Every lamp is like the next, also where its border meets a site of the sensor.
  "LED Wall": () => {
    const options = { angle: 0, moire: 1, scan: 0, panels: 0 };
    for (const pitch of [3, 8]) {
      const at = draw("LED Wall", [65, 49], flat([255, 0, 0]), { ...options, pitch });
      for (let y = 0; y < 40; y++)
        for (let x = 0; x < 56; x++)
          if (!near(at(x, y, 0), at(x + pitch, y, 0)) || !near(at(x, y, 0), at(x, y + pitch, 0)))
            return `lamps ${pitch} apart differ at ${x}, ${y}`;
    }
    const [from, to] = [0, 10].map((frame) => {
      const banded = { ...options, moire: 0, pitch: 2, scan: 1 };
      const at = draw("LED Wall", [16, 240], flat(255), banded, frame);
      const rows = count(240).map((y) => over(0, 16, y, y + 1, at));
      return rows.findIndex((v, y) => y > 60 && v < 0.8 * Math.max(...rows));
    });
    // 0.35 of a band for each unit of time, and a band is 240 / 2.3 rows.
    return near(to - from, (0.35 * 0.4 * 240) / 2.3, 3) ? undefined : `bands at ${from}, ${to}`;
  },
  // Flat water shows a bar as far below the horizon as it is above, only blurred.
  Ocean: () => {
    const bar: Picture = (_, y) => (y >= 48 && y < 52 ? 255 : 0);
    const options = { horizon: 0.5, height: 0, foam: 0, clear: 0, water: [0, 0, 0] };
    const at = draw("Ocean", [160, 120], bar, options);
    for (let y = 0; y < 60; y++) if (at(80, y) !== bar(80, y)) return `changes the sky at ${y}`;
    return at(80, 70) < 50 || at(80, 61) > 5 || at(80, 80) > 5 ? "no mirror at 70" : undefined;
  },
  // Pins of a bright box lean by depth × size × (−0.5, −0.8). The shine is a little off center.
  "Pin Art": () => {
    const box: Picture = (x, y) => (x >= 80 && x < 120 && y >= 60 && y < 120 ? 255 : 0);
    const [still, out] = [0, 1].map((depth) => {
      const at = draw("Pin Art", [200, 180], box, { size: 10, depth });
      const spots = count(200 * 180).filter((i) => at(i % 200, Math.floor(i / 200)) > 90);
      return [spots.map((i) => i % 200), spots.map((i) => Math.floor(i / 200))].map(
        (v) => total(v) / v.length,
      );
    });
    const [x, y] = [out[0] - still[0], out[1] - still[1]];
    return near(x, -5, 0.7) && near(y, -8, 0.7) ? undefined : `leans by ${x}, ${y}`;
  },
  // A hole of 6 blurs an edge over 6 pixels to each side, and light falls off as cos⁴.
  "Pinhole Camera": () => {
    const plain = { bend: 0, leak: 0, grain: 0 };
    const half: Picture = (x) => (x < 50 ? 0 : 160);
    const edge = draw("Pinhole Camera", [101, 81], half, { ...plain, edge: 0, hole: 6 });
    const full = light(edge(95, 40));
    if (edge(42, 40) || edge(57, 40) !== edge(95, 40)) return "blurs farther than the hole";
    if (!near(light(edge(49, 40)) + light(edge(50, 40)), full, 0.15 * full)) return "moves an edge";
    const wide = draw("Pinhole Camera", [101, 101], flat(150), { ...plain, edge: 1, hole: 0.5 });
    const fall = light(wide(100, 50)) / light(wide(50, 50));
    return near(fall, 1 / (1 + 0.55 * (50 / 50.5) ** 2) ** 2, 0.02) ? undefined : `edge ${fall}`;
  },
  // Eight pulses add up to the level they stand for, in steps of 1/255 of the light.
  "Plasma Display": () => {
    const still = { motion: 0, noise: 0, glow: 0, cell: 1 };
    const at = draw("Plasma Display", [256, 2], (x) => x, still);
    for (let x = 0; x < 256; x++) {
      const wanted = 255 * (Math.floor(light(x) * 255 + 0.5) / 255) ** (1 / 2.2);
      if (!near(at(x, 1), wanted)) return `${x} gave ${at(x, 1)} instead of ${wanted}`;
    }
    // From 01111111 to 10000000 all pulses swap, which shows only when the eye moves.
    const [calm, moving] = [0, 20].map((motion) => {
      const step: Picture = (x) => (x < 64 ? 186 : 187);
      const line = draw("Plasma Display", [128, 2], step, { ...still, motion });
      return Math.min(...count(128).map((x) => line(x, 1)));
    });
    return calm < 185 || moving > 100 ? `${calm} at rest and ${moving} in motion` : undefined;
  },
  // Grooves have the spacing and the direction that the options say.
  "Raked Sand": () => {
    for (const angle of [0, 90]) {
      const options = { spacing: 10, angle, bend: 0, tone: 0 };
      const at = draw("Raked Sand", [120, 120], flat(128), options);
      const rows = wave(
        count(120).map((i) => over(0, 120, i, i + 1, at)),
        10,
      );
      const columns = wave(
        count(120).map((i) => over(i, i + 1, 0, 120, at)),
        10,
      );
      const [strong, weak] = angle ? [columns, rows] : [rows, columns];
      if (strong < 500 || strong < 10 * weak) return `no grooves 10 apart at ${angle} degrees`;
    }
    return;
  },
  // Brighter pictures light more segments: none, 1, 7, 4, 2, 5, 0, 6, 8.
  "Seven-Segment": () => {
    const middles = [
      [0, -0.58],
      [0.28, -0.29],
      [0.28, 0.29],
      [0, 0.58],
      [-0.28, 0.29],
      [-0.28, -0.29],
      [0, 0],
    ];
    const digits = ["", "bc", "abc", "bcfg", "abdeg", "acdfg", "abcdef", "acdefg", "abcdefg"];
    const options = { size: 40, slant: 0, glow: 0, unlit: 0, lit: [255, 255, 255] };
    const shown = count(18).map((i) => {
      const at = draw("Seven-Segment", [120, 66], flat(i * 15), options);
      const isLit = middles.map(
        ([x, y]) => at(Math.floor(60 + 40 * x), Math.floor(33 + 40 * y)) > 70,
      );
      return digits.indexOf([..."abcdefg"].filter((_, k) => isLit[k]).join(""));
    });
    const inOrder = [...new Set(shown)].join("") === "012345678";
    return inOrder && shown.every((v, i) => !i || v >= shown[i - 1])
      ? undefined
      : `showed ${shown}`;
  },
  // The frame has the width of the option, soft over 4 pixels, and only a focus error blurs.
  "Slide Projector": () => {
    const plain = { focus: 0, dust: 0, lamp: 0, film: "EKTACHROME" };
    const at = draw("Slide Projector", [240, 160], flat(200), { ...plain, mount: 20 });
    const row = count(240).map((x) => at(x, 80) > at(120, 80) / 2);
    const [start, end] = [row.indexOf(true), 239 - row.lastIndexOf(true)];
    if (!near(start, 20, 2) || !near(end, 20, 2)) return `frames of ${start} and ${end}`;
    const half: Picture = (x) => (x < 80 ? 40 : 200);
    const edge = draw("Slide Projector", [160, 80], half, { ...plain, mount: 0 });
    return edge(80, 40) - edge(79, 40) < 100 ? "blurs without a focus error" : undefined;
  },
  // Without snow it is the picture, also where the noise is 0. Snow falls down and with the wind.
  Snowfall: () => {
    const bare = { settle: 0, cold: 0 };
    for (const frame of [0, 1, 40]) {
      const at = draw("Snowfall", [200, 160], flat(60), { ...bare, amount: 0 }, frame);
      if (over(0, 200, 0, 160, (x, y) => +(at(x, y) !== 60))) return `a flake in frame ${frame}`;
    }
    const [before, after] = [20, 22].map((frame) =>
      draw("Snowfall", [200, 160], flat(0), { ...bare, wind: 2, amount: 0.8 }, frame),
    );
    const miss = (dx: number, dy: number) =>
      over(10, 190, 10, 150, (x, y) => (after(x, y) - before(x - dx, y - dy)) ** 2);
    const others = [miss(0, 0), miss(-3, 1), miss(-3, -1), miss(3, -1)];
    return miss(3, 1) < Math.min(...others) ? undefined : "does not fall with the wind";
  },
  // A turn takes 1.6 of every 4 beats, which is 25 of 62.5 frames. A card at rest is still.
  "Split-Flap Board": () => {
    const options = { flaps: "COLORS", size: 20 };
    const card = (flips: number, frame: number) =>
      draw("Split-Flap Board", [20, 30], flat(200), { ...options, flips }, frame);
    const rest = card(0, 0);
    const isMoved = (at: Pixel) =>
      over(0, 20, 0, 30, (x, y) => +!near(at(x, y), rest(x, y), 3)) > 0;
    if (isMoved(card(0, 77))) return "turns without flips";
    const turning = count(125).filter((frame) => isMoved(card(1, frame))).length;
    return near(turning, 50, 4) ? undefined : `turned in ${turning} of 125 frames`;
  },
  // Each dye takes away one primary, and the red and blue strips part in opposite directions.
  Technicolor: () => {
    const plain = { grain: 0, key: 0, speed: 0 };
    for (const c of [0, 1, 2]) {
      const pure = [0, 1, 2].map((i) => (i === c ? 255 : 0));
      const at = draw("Technicolor", [9, 9], flat(pure), { ...plain, shift: 0 });
      const got = [0, 1, 2].map((i) => at(4, 4, i));
      if (got.some((v, i) => (i === c ? v < 170 : v > 40))) return `${pure} became ${got}`;
    }
    const spot: Picture = (x, y) => (x >= 38 && x < 43 && y >= 28 && y < 33 ? 255 : 0);
    const at = draw("Technicolor", [81, 61], spot, { ...plain, shift: 8 });
    const [red, green, blue] = [0, 1, 2].map((c) => {
      const lit = count(81 * 61).filter((i) => at(i % 81, Math.floor(i / 81), c) > 186);
      return total(lit.map((i) => i % 81)) / lit.length - 40;
    });
    // 8 × 0.8 pixels, and up to 8 × 0.3 more or less for the weave.
    return near(green, 0, 0.5) && near(blue, 6.4, 3) && near(red, -blue, 0.5)
      ? undefined
      : `strips at ${red}, ${green}, ${blue}`;
  },
  // No rain is no drops, and neither trunk nor forks of lightning reach below the ground.
  Thunderstorm: () => {
    const clear = { clouds: 0, dark: 0, rain: 0 };
    for (const frame of [0, 1, 40]) {
      const at = draw("Thunderstorm", [200, 160], flat(60), { ...clear, strikes: 0 }, frame);
      if (over(0, 200, 0, 160, (x, y) => +(at(x, y) !== 60))) return `a drop in frame ${frame}`;
    }
    let seen = 0;
    for (const seed of [3, 7])
      for (let frame = 0; frame < 60; frame += 4) {
        const options = { ...clear, strikes: 3, flash: 0, ground: 0.3, seed };
        const at = draw("Thunderstorm", [200, 160], flat(0), options, frame);
        for (let i = 0; i < 200 * 160; i++) {
          if (at(i % 200, Math.floor(i / 200), 2) < 40) continue;
          seen++;
          if (i >= 200 * 49) return `lightning in row ${Math.floor(i / 200)}, the ground is at 48`;
        }
      }
    return seen ? undefined : "no lightning";
  },
  // The sun is where the options put it, to about a pixel.
  "Volumetric Clouds": () => {
    for (const [lightX, lightY] of [
      [0.3, 0.3],
      [0.8, 0.6],
    ]) {
      const options = { where: "ALL", behind: 0, cover: 0, surface: "BRIGHTNESS", lightX, lightY };
      const at = draw("Volumetric Clouds", [200, 150], flat(40), options);
      const sun = count(200 * 150).filter((i) => at(i % 200, Math.floor(i / 200)) > 235);
      const x = total(sun.map((i) => (i % 200) + 0.5)) / sun.length / 200;
      const y = total(sun.map((i) => Math.floor(i / 200) + 0.5)) / sun.length / 150;
      if (!near(x, lightX, 0.01) || !near(y, lightY, 0.01)) return `sun at ${x}, ${y}`;
    }
    return;
  },
};

export async function runDevicesContracts(): Promise<CheckResult> {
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
