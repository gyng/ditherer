import { filterIndex } from "@gyng/ditherer-filters";
import { canvasPixels } from "../fixtures";
import type { CheckResult } from "../types";

const W = 160,
  H = 120;
type Color = readonly [number, number, number];
type Pixels = Uint8ClampedArray;

function picture(color: (x: number, y: number) => Color | number) {
  const image = new ImageData(W, H);
  for (let i = 0; i < W * H; i++) {
    const c = color(i % W, Math.floor(i / W));
    image.data.set(typeof c === "number" ? [c, c, c, 255] : [...c, 255], i * 4);
  }
  return image;
}

async function draw(name: string, image: ImageData, options: Record<string, unknown> = {}) {
  const input = document.createElement("canvas");
  input.width = W;
  input.height = H;
  input.getContext("2d")!.putImageData(image, 0, 0);
  const filter = filterIndex[name];
  const out = canvasPixels(
    (await filter.func(input, {
      ...filter.defaults,
      _frameIndex: 0,
      _webglAcceleration: true,
      ...options,
    })) as HTMLCanvasElement,
  );
  if (!out || out.length !== image.data.length) throw Error(`${name} readback failed`);
  return out;
}

const at = (p: Pixels, x: number, y: number, channel = 0) => p[4 * (y * W + x) + channel];
const light = (p: Pixels, x: number, y: number) =>
  0.2126 * at(p, x, y) + 0.7152 * at(p, x, y, 1) + 0.0722 * at(p, x, y, 2);
const mean = (p: Pixels, channel = 0) => {
  let sum = 0;
  for (let i = channel; i < p.length; i += 4) sum += p[i];
  return sum / (W * H);
};
const furthest = (a: Pixels, b: Pixels) =>
  a.reduce((most, v, i) => Math.max(most, Math.abs(v - b[i])), 0);

/** Main direction of the lines in degrees, positive down to the right (structure tensor). */
function direction(p: Pixels) {
  let a = 0,
    b = 0;
  for (let y = 12; y < H - 12; y++)
    for (let x = 12; x < W - 12; x++) {
      const gx = light(p, x + 1, y) - light(p, x - 1, y),
        gy = light(p, x, y + 1) - light(p, x, y - 1);
      a += gy * gy - gx * gx;
      b -= 2 * gx * gy;
    }
  return (Math.atan2(b, a) * 90) / Math.PI;
}
const turned = (a: number, b: number) => Math.abs(((((a - b + 90) % 180) + 180) % 180) - 90);

/** Where a level or upright step from 40 to 215 lies, less where it lay before. */
async function moved(
  name: string,
  options: Record<string, unknown>,
  down: boolean,
  middle: number,
) {
  const last = (down ? H : W) - 4;
  const p = await draw(
    name,
    picture((x, y) => ((down ? y : x) < middle ? 40 : 215)),
    options,
  );
  const profile = (from: number, to: number) => {
    let sum = 0;
    for (let i = from; i < to; i++)
      for (let j = 0; j < (down ? W : H); j++) sum += down ? light(p, j, i) : light(p, i, j);
    return sum / (down ? W : H);
  };
  // The border has no neighbors to one side, so leave 4 pixels out.
  const dark = profile(4, 20) / 16,
    bright = profile(last - 16, last) / 16;
  return ((last - 4) * bright - profile(4, last)) / (bright - dark) + 4 - middle;
}

/** Contours of these stripes lie at -45 and 45 degrees. */
const stripes = (down: number) => picture((x, y) => 128 + 110 * Math.sin((x + down * y) / 14));

const INKS = [
  [0.945, 0.895, 0.77],
  [0.075, 0.15, 0.3],
  [0.16, 0.33, 0.53],
  [0.47, 0.63, 0.7],
  [0.75, 0.83, 0.79],
  [0.76, 0.25, 0.17],
  [0.9, 0.56, 0.42],
  [0.88, 0.68, 0.32],
  [0.27, 0.41, 0.3],
  [0.6, 0.68, 0.42],
  [0.45, 0.27, 0.2],
  [0.86, 0.8, 0.68],
];

/** Share of the ink in a circle around the middle that hangs together with the largest piece. */
function largestPiece(p: Pixels) {
  const left = new Set<number>();
  for (let i = 0; i < W * H; i++)
    if (p[4 * i] < 150 && Math.hypot((i % W) - W / 2, Math.floor(i / W) - H / 2) < 56) left.add(i);
  const total = left.size;
  let most = 0;
  for (const start of left) {
    const queue = [start];
    left.delete(start);
    let size = 0;
    for (let i = queue.pop(); i !== undefined; i = queue.pop()) {
      size++;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const x = (i % W) + dx;
          if (x >= 0 && x < W && left.delete(i + dy * W + dx)) queue.push(i + dy * W + dx);
        }
    }
    most = Math.max(most, size);
  }
  return most / total;
}

export async function runCraftContracts(): Promise<CheckResult> {
  const errors: string[] = [];
  const flat = (c: Color | number) => picture(() => c);
  const expect = (ok: boolean, reason: string) => {
    if (!ok) errors.push(reason);
  };

  // Strokes lie along the contours. Every stroke swings by up to 40 degrees at
  // random, and a few hundred of them average that out to a few degrees.
  const strokes: [string, Record<string, unknown>][] = [
    ["Brush Strokes", { relief: 0 }],
    ["Impasto", { depth: 0, shine: 0 }],
    ["Soft Pastel", {}],
    ["Starry Swirls", { swirl: 0, relief: 0, speed: 0 }],
    ["Linocut", { shift: 0, dry: 0, carve: 1 }],
  ];
  for (const [name, options] of strokes)
    for (const side of [-1, 1]) {
      const angle = direction(await draw(name, stripes(-side), options));
      expect(
        turned(angle, 45 * side) < 15,
        `${name} strokes lie at ${angle.toFixed(0)}, contours at ${45 * side}`,
      );
    }

  // Colors stay below the marks that show them. The marks are placed at random, so take
  // the average of several steps. Ukiyo-e moves its blocks by 0.7 and 0.4 pixels on purpose.
  for (const down of [false, true])
    for (const [name, options, most] of [
      ["Pointillism", { size: 20, divide: 0 }, 2.5],
      ["Ukiyo-e", { size: 8, line: 0, sky: 0, grain: 0 }, 1.5],
    ] as const) {
      let by = 0;
      for (const middle of [40, 50, 60, 70, 80])
        by += (await moved(name, options, down, middle)) / 5;
      expect(Math.abs(by) < most, `${name} moved the picture by ${by.toFixed(1)} pixels`);
    }

  const gray = flat(150);
  {
    const quiet = { disks: 0, amount: 1, size: 40 };
    const dark = flat(60),
      bright = flat(200);
    expect(
      furthest(await draw("Anime Sparkles", dark, quiet), dark.data) < 2 &&
        mean(await draw("Anime Sparkles", bright, quiet)) > 201,
      "Anime Sparkles did not keep to what is bright",
    );
    // Several times, as a hash of exactly 0 used to leave one star.
    for (const _frameIndex of [0, 20, 40])
      expect(
        furthest(
          await draw("Anime Sparkles", gray, { ...quiet, amount: 0, threshold: 0, _frameIndex }),
          gray.data,
        ) < 2,
        "Anime Sparkles drew a star at amount 0",
      );
  }

  {
    const angle = direction(await draw("Chalkboard", flat(120), { angle: 30, lines: 0, dust: 0 }));
    expect(turned(angle, 30) < 10, `Chalkboard strokes lie at ${angle.toFixed(0)} instead of 30`);
    const chalk: number[] = [];
    for (const v of [60, 130, 220]) chalk.push(mean(await draw("Chalkboard", flat(v))));
    expect(chalk[0] < chalk[1] && chalk[1] < chalk[2], "Chalkboard puts less chalk on light parts");
  }

  {
    const change = async (v: number, option: string) =>
      furthest(
        await draw("Circuit Board", flat(v), { pads: 0, chips: 0, [option]: 1 }),
        await draw("Circuit Board", flat(v), { pads: 0, chips: 0 }),
      );
    expect(
      (await change(230, "pads")) > 50 &&
        (await change(20, "pads")) === 0 &&
        (await change(20, "chips")) > 50 &&
        (await change(230, "chips")) === 0,
      "Circuit Board pads belong on light parts only and chips on dark ones",
    );
  }

  {
    const wax: number[] = [];
    for (const press of [0, 0.5, 1])
      wax.push(mean(await draw("Crayon", flat(110), { press, outline: 0 })));
    expect(wax[0] > wax[1] && wax[1] > wax[2], "Crayon pressure does not add wax");
  }

  {
    // Only the lighter tone curve and 13% of brush texture (plus rounding) are left.
    const ramp = picture((x, y) => 30 + x + (y >> 1));
    const neutral = { shift: 0, shading: 0, earth: 0, line: 0 };
    const out = await draw("Cubist", ramp, neutral);
    let worst = 0;
    for (let y = 4; y < H - 4; y++)
      for (let x = 4; x < W - 4; x++)
        worst = Math.max(
          worst,
          Math.abs(at(out, x, y, 1) / (255 * (at(ramp.data, x, y) / 255) ** 0.85) - 1),
        );
    expect(worst < 0.16, `Cubist changed the picture by ${worst.toFixed(2)} at neutral settings`);
  }

  {
    const paint = [200, 80, 60] as const;
    const kept = await draw("Fresco", flat(paint), { fading: 0, cracks: 0, flaking: 0 });
    // The rough wall varies the brightness by 9% around it.
    expect(
      paint.every((v, c) => Math.abs(mean(kept, c) / v - 1) < 0.09),
      "Fresco faded without fading",
    );
    const bare: number[] = [];
    for (const flaking of [0, 0.5, 1]) bare.push(mean(await draw("Fresco", flat(0), { flaking })));
    expect(bare[0] < bare[1] && bare[1] < bare[2], "Fresco flaking does not bare the plaster");
  }

  for (const [where, tone] of [
    ["LIGHT", 0],
    ["DARK", 255],
  ] as const) {
    const gilt = async (amount: number) => {
      const p = await draw("Gold Leaf", flat(tone), { where, amount, pattern: 0, wear: 0 });
      return mean(p) - mean(p, 2);
    };
    // Gold is at least (79, 54, 18) before its seams, dust and shade.
    expect(Math.abs(await gilt(0)) < 1, `Gold Leaf gilds ${where} parts at amount 0`);
    const full = await gilt(1);
    expect(full > 50, `Gold Leaf leaves ${where} parts half bare at amount 1 (${full.toFixed(0)})`);
  }

  {
    // Without a swing the rosettes are circles, one spacing apart.
    const p = await draw("Guilloché", flat(128), { spacing: 10, amplitude: 0 });
    for (const r of [15, 25, 35, 45, 55])
      expect(
        at(p, W / 2 + r, H / 2) < at(p, W / 2 + r - 5, H / 2) - 40 &&
          at(p, W / 2 + r, H / 2) < at(p, W / 2 + r + 2, H / 2) - 40,
        `Guilloché has no ring at ${r} pixels`,
      );
  }

  {
    // The share of a printed tone, from the definition. Paper is 247, ink 13.
    const share = async (v: number, black: number) =>
      (247.4 - mean(await draw("Manga Page", flat(v), { dots: 8, black }))) / 234.6;
    const tone = await share(130, 0.76);
    expect(Math.abs(tone - 0.327) < 0.015, `Manga Page prints ${tone.toFixed(3)} instead of 0.327`);
    const solid = await share(0, 1);
    expect(solid > 0.99, `Manga Page covers only ${solid.toFixed(2)} of what is black`);
  }

  {
    // Without shine a sequin only shades the color below its center.
    const size = 20,
      colors = picture((x, y) => [60 + x, 60 + y, 120]);
    const p = await draw("Sequins", colors, { size, shine: 0 });
    for (const [column, row] of [
      [2, 4],
      [5, 6],
      [3, 8],
    ]) {
      const x = (column + 0.5) * size,
        y = row * size * 0.5,
        // Below its center, where no sequin of the rows above lies.
        blue = at(p, x, y + 6, 2) / 120;
      expect(
        Math.abs(at(p, x, y + 6) / blue - 59.5 - x) < 6 &&
          Math.abs(at(p, x, y + 6, 1) / blue - 59.5 - y) < 6,
        `Sequins took the color of ${column}/${row} from elsewhere`,
      );
    }
  }

  {
    const p = await draw("Spiral Line", flat(128), { spacing: 10 });
    // To the right the line passes at half a spacing, then once every spacing.
    for (const r of [15, 35, 55])
      expect(
        at(p, W / 2 + r, H / 2) < 130 && at(p, W / 2 + r + 5, H / 2) > 200,
        `Spiral Line is not at ${r} pixels`,
      );
    const one = largestPiece(await draw("Spiral Line", flat(60), { spacing: 14, wobble: 1 }));
    expect(one > 0.9, `Spiral Line breaks: ${(100 * one).toFixed(0)}% of a shaken line is joined`);
  }

  {
    const half = picture((_, y) => (y < 40 ? 0 : 150));
    const fixed = { mist: 0, shift: 0 };
    const wet = await draw("Stencil Spray", half, { ...fixed, drips: 1 });
    const dry = await draw("Stencil Spray", half, { ...fixed, drips: 0 });
    let ran = 0;
    for (let x = 0; x < W; x++) if (at(dry, x, 56) - at(wet, x, 56) > 60) ran++;
    expect(ran > 4, "Stencil Spray does not drip");
    const under = picture((_, y) => (y > 80 ? 0 : 150));
    const a = await draw("Stencil Spray", under, { ...fixed, drips: 1 });
    const b = await draw("Stencil Spray", under, { ...fixed, drips: 0 });
    let up = 0;
    for (let x = 0; x < W; x++) up = Math.max(up, Math.abs(at(a, x, 64) - at(b, x, 64)));
    expect(up < 2, "Stencil Spray drips upward");
  }

  {
    const p = await draw(
      "Toy Bricks",
      picture((x, y) => [x, 2 * y, 130]),
      { size: 16, colors: 5, gloss: 0 },
    );
    // The middle of a stud is 6% lighter than its color, which is one of five shades.
    const shade = (v: number) =>
      Math.min(255, 255 * 1.06 * (0.06 + 0.22 * Math.floor((v / 255) * 4.999)));
    for (const [x, y] of [
      [24, 24],
      [72, 56],
      [136, 104],
    ])
      expect(
        Math.abs(at(p, x, y) - shade(x - 0.5)) < 4 &&
          Math.abs(at(p, x, y, 1) - shade(2 * y - 1)) < 4,
        `Toy Bricks took the color of the stud at ${x}/${y} from elsewhere`,
      );
  }

  {
    const size = 20,
      p = await draw("Truchet Tiles", gray, { size });
    let gap = 0;
    for (let x = size; x < W; x += size)
      for (let y = 0; y < H; y++) gap = Math.max(gap, Math.abs(at(p, x, y) - at(p, x - 1, y)));
    for (let y = size; y < H; y += size)
      for (let x = 0; x < W; x++) gap = Math.max(gap, Math.abs(at(p, x, y) - at(p, x, y - 1)));
    // Next to a border the lines cross it at right angles.
    expect(gap < 12, `Truchet Tiles do not join, off by ${gap}`);
    for (const side of [-1, 1]) {
      const slope = picture((x, y) => 128 + (x - W / 2 - side * (y - H / 2)) * 0.6);
      const angle = direction(await draw("Truchet Tiles", slope, { size, guide: true }));
      expect(
        turned(angle, 45 * side) < 15,
        `Truchet Tiles lie at ${angle.toFixed(0)}, contours at ${45 * side}`,
      );
    }
  }

  for (const color of [
    [0, 0, 0],
    [67, 131, 29],
    [201, 137, 87],
    [40, 90, 200],
    [250, 250, 250],
  ] as Color[]) {
    const p = await draw("Ukiyo-e", flat(color), { sky: 0, grain: 0, line: 0 });
    // Fibers of the paper darken an ink by up to 5% and brighten it by 4%.
    const known = INKS.some((ink) => {
      const by = ink.map((v, c) => at(p, 80, 60, c) / 255 / v),
        most = Math.max(...by),
        least = Math.min(...by);
      return most < 1.06 && least > 0.93 && most - least < 0.05;
    });
    expect(known, `Ukiyo-e printed ${color.join("/")} with an unknown ink`);
  }

  {
    const wash = picture((x) => (x < W / 2 ? [90, 90, 150] : [230, 230, 235]));
    const rim = async (edge: number) => {
      const p = await draw("Watercolor", wash, { loose: 0, grain: 0, water: 0, edge });
      let near = 0,
        far = 0;
      for (let y = 0; y < H; y++)
        for (let x = 0; x < 6; x++) {
          near += light(p, W / 2 - 7 + x, y);
          far += light(p, 30 + x, y);
        }
      return (far - near) / (6 * H);
    };
    const [none, full] = [await rim(0), await rim(1)];
    expect(full > none + 4, `Watercolor edges dry only ${(full - none).toFixed(1)} darker`);
  }

  return errors.length ? { ok: false, reason: errors.join(", ") } : { ok: true };
}
