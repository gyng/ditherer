import { filterIndex, nearest } from "@gyng/ditherer-filters";
import { canvasPixels } from "../fixtures";
import type { CheckResult } from "../types";

type RGB = number[];
type Pixel = (x: number, y: number) => RGB;

const luma = ([r, g, b]: RGB) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const clamp = (v: number, low = 0, high = 1) => Math.max(low, Math.min(high, v));
const smooth = (low: number, high: number, v: number) => {
  const t = clamp((v - low) / (high - low));
  return t * t * (3 - 2 * t);
};
const mix = (a: RGB, b: RGB, t: number) => a.map((v, k) => v + (b[k] - v) * t);
const gray = (v: number) => [v, v, v];
const toLight = (v: number) =>
  v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4;
const toByte = (v: number) => 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
const packed = (c: ArrayLike<number>, i = 0) => (c[i] << 16) | (c[i + 1] << 8) | c[i + 2];

async function draw(
  name: string,
  width: number,
  height: number,
  pixel: Pixel,
  options: Record<string, unknown> = {},
) {
  const source = document.createElement("canvas");
  source.width = width;
  source.height = height;
  const image = new ImageData(width, height);
  for (let i = 0; i < width * height; i++) {
    const [r, g, b, a = 255] = pixel(i % width, Math.floor(i / width));
    image.data.set([r, g, b, a], i * 4);
  }
  source.getContext("2d")!.putImageData(image, 0, 0);
  const filter = filterIndex[name];
  const out = canvasPixels(
    (await filter.func(source, { ...filter.defaults, ...options })) as HTMLCanvasElement,
  );
  if (!out) throw new Error(`${name} gave no pixels`);
  return out;
}

const colorsOf = (out: Uint8ClampedArray) => {
  const colors = new Set<number>();
  for (let i = 0; i < out.length; i += 4) if (out[i + 3]) colors.add(packed(out, i));
  return colors;
};
const meanOf = (out: Uint8ClampedArray, channel = 0) => {
  let sum = 0;
  for (let i = channel; i < out.length; i += 4) sum += out[i];
  return (4 * sum) / out.length;
};

// All grays, the corners of the RGB cube and colors spread through it.
const swatches = Array.from({ length: 384 }, (_, i) =>
  i < 256
    ? gray(i)
    : i < 264
      ? [1, 2, 4].map((bit) => (i & bit ? 255 : 0))
      : [(i * 37) % 256, (i * 91) % 256, (i * 151) % 256],
);

// Each answer is worked out per color from the definition of the filter.
const transfers: [string, Record<string, unknown>, (c: RGB) => RGB][] = [
  ["Color shift", { hue: 120 }, ([r, g, b]) => [b, r, g]],
  ["Color shift", { hue: -120 }, ([r, g, b]) => [g, b, r]],
  ["Color shift", { saturation: -1 }, (c) => gray(Math.max(...c))],
  [
    "Duotone",
    { shadowCurve: 2, highlightCurve: 0.5 },
    (c) => {
      const l = clamp(luma(c) / 255);
      const second = mix([244, 237, 224], [255, 107, 107], 0.72 * Math.sqrt(4 * l * (1 - l)));
      return mix(second, [13, 2, 33], (1 - l) ** 2);
    },
  ],
  [
    "Gradient Map",
    { color1: [10, 200, 0], color2: [90, 0, 255], color3: [255, 60, 5] },
    (c) => {
      const l = luma(c) / 127.5;
      return l < 1
        ? mix([10, 200, 0], [90, 0, 255], l)
        : mix([90, 0, 255], [255, 60, 5], clamp(l - 1));
    },
  ],
  // The published operators work on linear light. The result is encoded again.
  [
    "LUT",
    { preset: "REINHARD", exposure: 1 },
    (c) => c.map((v) => toByte((2 * toLight(v)) / (1 + 2 * toLight(v)))),
  ],
  [
    "LUT",
    { preset: "ACES" },
    (c) =>
      c.map((v) => {
        const x = toLight(v);
        return toByte(clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14)));
      }),
  ],
  [
    "LUT",
    { preset: "UNCHARTED2" },
    (c) => {
      const curve = (x: number) =>
        (x * (0.15 * x + 0.05) + 0.004) / (x * (0.15 * x + 0.5) + 0.06) - 0.02 / 0.3;
      return c.map((v) => toByte(curve(2 * toLight(v)) / curve(11.2)));
    },
  ],
  // The threshold stays the middle of the feather beside black and white.
  ["Luma Matte", { threshold: 10, feather: 30 }, (c) => mix(gray(0), c, smooth(-20, 40, luma(c)))],
  [
    "Luma Matte",
    { threshold: 60, feather: 40, invert: true, backgroundMode: "WHITE" },
    (c) => mix(c, gray(255), smooth(20, 100, luma(c))),
  ],
  [
    "Binarize",
    { thresholdG: 128 },
    ([r, g, b]) => [+(r > 127), +(g > 128), +(b > 127)].map((v) => v * 255),
  ],
  // Middle gray in linear light is byte 188.
  ["Binarize", { _linearize: true }, (c) => c.map((v) => (v >= 188 ? 255 : 0))],
  ["Bit crush", { bits: 2 }, (c) => c.map((v) => Math.round(v / 85) * 85)],
  // At full smoothness each half of a band is half an S-curve.
  [
    "Smooth Posterize",
    { levels: 3, smoothness: 1 },
    (c) =>
      c.map((v) => {
        const band = v < 127.5 ? 0 : 1;
        const t = v / 127.5 - band;
        return 127.5 * (band + (t < 0.5 ? t * t * (3 - 2 * t) : 1 - (1 - t) ** 2 * (1 + 2 * t)));
      }),
  ],
];

async function checkTransfers(errors: string[]) {
  for (const [name, options, answer] of transfers) {
    const out = await draw(name, 32, 12, (x, y) => swatches[y * 32 + x], options);
    // One level covers rounding of the result and of the intermediate colors.
    const wrong = swatches.findIndex((c, i) => {
      const wanted = answer(c);
      return out[4 * i + 3] !== 255 || wanted.some((v, k) => Math.abs(v - out[4 * i + k]) > 1.01);
    });
    if (wrong >= 0)
      errors.push(
        `${name} ${JSON.stringify(options)} turned ${swatches[wrong]} into ${out.slice(4 * wrong, 4 * wrong + 3)}, not ${answer(swatches[wrong]).map(Math.round)}`,
      );
  }

  // The matte is a smoothstep of the distance in Rec.709 Cb and Cr.
  const chroma = (c: RGB) => [(c[0] - luma(c)) / 1.5748 / 255, (c[2] - luma(c)) / 1.8556 / 255];
  const key = chroma([0, 255, 0]);
  for (const feather of [0, 0.3]) {
    const out = await draw("Chroma key", 32, 12, (x, y) => swatches[y * 32 + x], { feather });
    const wrong = swatches.findIndex((c, i) => {
      const [r, b] = chroma(c);
      const d = Math.hypot(r - key[0], b - key[1]);
      const keep = smooth(0.15, 0.15 + Math.max(0.0001, feather), d);
      return (
        Math.abs(255 * keep - out[4 * i + 3]) > 1.01 ||
        (keep === 1 && c.some((v, k) => v !== out[4 * i + k]))
      );
    });
    if (wrong >= 0) errors.push(`Chroma key (feather ${feather}) got ${swatches[wrong]} wrong`);
  }
}

async function checkNeighborhoods(errors: string[]) {
  // Beside a step of 80 a box of 7 has 4/7 of its samples on the near side.
  // A cutout must not brighten: nothing is known about the color behind it.
  let out = await draw("Grain Merge", 32, 9, (x) => gray(x < 16 ? 80 : 160), { strength: 0.5 });
  if (Math.abs(out[4 * 15] - 62.9) > 1.5 || Math.abs(out[4 * 16] - 177.1) > 1.5 || out[0] !== 80)
    errors.push(`Grain Merge gave ${out[4 * 15]} and ${out[4 * 16]} beside a step`);
  out = await draw("Grain Merge", 32, 9, (x) => (x < 16 ? [0, 0, 0, 0] : gray(100)), {
    strength: 2,
  });
  if (out[4 * 16] !== 100) errors.push(`Grain Merge raised a cutout edge to ${out[4 * 16]}`);

  // A Sobel kernel sees a vertical step from the two columns beside it, with
  // four times its height. Each further pixel of width adds one on both sides.
  for (const [edgeThreshold, inked] of [
    [79, 4],
    [81, 0],
  ]) {
    out = await draw("Posterize Edges", 32, 9, (x) => gray(x < 16 ? 100 : 120), {
      edgeWidth: 2,
      edgeThreshold,
      edgeColor: [255, 0, 0],
    });
    const row = Array.from({ length: 32 }, (_, x) => packed(out, 4 * (4 * 32 + x)));
    if (row.some((c, x) => (c === 0xff0000) !== (x >= 16 - inked / 2 && x < 16 + inked / 2)))
      errors.push(`Posterize Edges drew a wrong outline at threshold ${edgeThreshold}`);
  }

  // Small steps become a monotonic ramp. A step above the threshold stays.
  out = await draw("Deband", 64, 9, (x) => gray(x < 32 ? 100 : 104), { grain: 0 });
  const ramp = Array.from({ length: 64 }, (_, x) => out[4 * (4 * 64 + x)]);
  if (ramp.some((v, x) => x && v < ramp[x - 1]) || new Set(ramp).size < 4 || ramp[8] !== 100)
    errors.push("Deband did not smooth a step of four levels");
  out = await draw("Deband", 64, 9, (x) => gray(x < 32 ? 100 : 108), { grain: 0 });
  if (colorsOf(out).size !== 2) errors.push("Deband blurred a step above its threshold");

  // The threshold itself is the largest step to smooth.
  out = await draw("Deband", 64, 9, (x) => gray(x < 32 ? 100 : 107), { grain: 0 });
  if (out[4 * 31] === 100 || out[4 * 32] === 107)
    errors.push("Deband kept a step as large as its threshold");

  // The recent average is 60, so a pixel at 100 has moved by 40.
  const average = new Float32Array(16 * 9 * 4).fill(60);
  for (const [baseline, wanted] of [
    ["ORIGINAL", 180],
    ["BLACK", 80],
  ] as const) {
    out = await draw("Echo Combiner", 16, 9, () => gray(100), { baseline, _ema: average });
    if (out[0] !== wanted) errors.push(`Echo Combiner ${baseline} gave ${out[0]}, not ${wanted}`);
  }

  // Only foliage is painted. Fine texture in it merges into flat dabs.
  const texture: Pixel = (x, y) =>
    x < 32 ? [60, 110 + ((x + y) % 2) * 40, 40] : [224, 172, 132 + (y % 2) * 8];
  out = await draw("Foliage Simplifier", 64, 40, texture);
  let before = 0,
    after = 0,
    skin = 0;
  for (let y = 0; y < 40; y++)
    for (let x = 0; x < 64; x++) {
      const i = 4 * (y * 64 + x);
      if (x > 0 && x < 20) {
        before += Math.abs(texture(x, y)[1] - texture(x - 1, y)[1]);
        after += Math.abs(out[i + 1] - out[i - 3]);
      }
      if (x > 50) skin += Math.abs(out[i] - 224) + Math.abs(out[i + 1] - 172);
    }
  if (after > before / 4 || skin > 0)
    errors.push(`Foliage Simplifier kept ${after}/${before} of the texture, changed skin ${skin}`);
}

async function checkDithers(errors: string[]) {
  // Every 4x4 tile holds each rank once, so a flat tone is kept to one rank.
  for (const levels of [2, 5])
    for (const v of [40, 128, 215]) {
      const out = await draw("Edge-aware Dither", 32, 16, () => gray(v), { levels });
      if (Math.abs(meanOf(out) - v) > 255 / (levels - 1) / 16)
        errors.push(`Edge-aware Dither (${levels} levels) turned ${v} into ${meanOf(out)}`);
    }
  // In linear light the share of white is the light of the tone, to one rank.
  for (const v of [128, 200]) {
    const edgeAware = await draw("Edge-aware Dither", 32, 16, () => gray(v), {
      levels: 2,
      _linearize: true,
    });
    const gradient = await draw("Dither Gradient", 32, 16, () => gray(70), {
      color1: gray(v),
      color2: gray(v),
      amount: 1,
      sourceInfluence: 0,
      _linearize: true,
    });
    const printed = toLight((v - 127.5) * 1.15 + 127.5);
    if (Math.abs(meanOf(edgeAware) / 255 - toLight(v)) > 1 / 16)
      errors.push(`Edge-aware Dither gave ${v} the light ${meanOf(edgeAware) / 255}`);
    if (Math.abs(meanOf(gradient) / 255 - printed) > 1 / 16)
      errors.push(`Dither Gradient gave ${v} the light ${meanOf(gradient) / 255}`);
  }
  // At full protection a strong outline is rounded without dots.
  const edge = await draw("Edge-aware Dither", 32, 16, (x) => gray(x < 16 ? 100 : 255), {
    levels: 2,
    protection: 100,
  });
  if (Array.from({ length: 16 }, (_, y) => edge[4 * (y * 32 + 15)]).some((v) => v !== 0))
    errors.push("Edge-aware Dither put dots on a protected outline");

  // Measured at pixel centers. Contrast 1.15 is part of the print style.
  for (const [angle, place] of [
    [0, (x: number) => (x + 0.5) / 23],
    [180, (x: number) => 1 - (x + 0.5) / 23],
    [90, (_: number, y: number) => (y + 0.5) / 15],
  ] as [number, (x: number, y: number) => number][]) {
    const out = await draw("Dither Gradient", 23, 15, () => gray(70), {
      angle,
      color1: gray(0),
      color2: gray(255),
      amount: 0,
      sourceInfluence: 0,
      palette: { ...nearest, options: { levels: 256 } },
    });
    let most = 0;
    for (let i = 0; i < 23 * 15; i++) {
      const wanted = 255 * clamp((place(i % 23, Math.floor(i / 23)) - 0.5) * 1.15 + 0.5);
      most = Math.max(most, Math.abs(out[4 * i] - wanted));
    }
    if (most > 1.01) errors.push(`Dither Gradient at ${angle} degrees was off by ${most}`);
  }
}

async function checkPalettes(errors: string[]) {
  const inks = [
    [0, 0, 0],
    [255, 255, 255],
    [250, 10, 20],
    [10, 11, 12],
    [30, 200, 90],
  ];
  const tiles: Pixel = (x, y) => inks[((x >> 3) * 2 + (y >> 3)) % 5];
  for (const [name, options] of [
    ["Octree Quantize", { levels: 5, sampleRate: 1 }],
    ["Cluster Quantize", { colors: 5, cohesion: 0 }],
    ["Palette Optimizer", { colors: 5 }],
  ] as const) {
    const out = await draw(name, 64, 40, tiles, options);
    if (out.some((v, i) => i % 4 < 3 && v !== tiles((i >> 2) % 64, Math.floor(i / 256))[i % 4]))
      errors.push(`${name} changed a picture that already fits its palette`);
  }

  // Shades one level apart, one of them between the sampled pixels.
  const close: Pixel = (x, y) => (x === 5 && y === 3 ? [77, 1, 2] : gray(10 + (x % 2)));
  const kept = await draw("Octree Quantize", 32, 9, close);
  if (kept.some((v, i) => i % 4 < 3 && v !== close((i >> 2) % 32, Math.floor(i / 128))[i % 4]))
    errors.push("Octree Quantize changed one of three colors");

  // More than 4096 colors through the whole cube, then a flat locked ink.
  const many: Pixel = (x, y) => {
    const i = y * 96 + x;
    return y < 56
      ? [(i * 37) % 256, (i * 101 + (i >> 8)) % 256, (i * 197 + y) % 256]
      : [251, 17, 3];
  };
  for (const [name, options, limit] of [
    ["Octree Quantize", { levels: 2, sampleRate: 1 }, 2],
    ["Octree Quantize", { levels: 6, sampleRate: 1 }, 6],
    ["Cluster Quantize", { colors: 7 }, 7],
    ["Palette Optimizer", { colors: 7, locked: "fb1103" }, 7],
  ] as const) {
    const out = await draw(name, 96, 64, many, options);
    const colors = colorsOf(out);
    if (colors.size > limit) errors.push(`${name} used ${colors.size} colors of ${limit}`);
    if (name === "Palette Optimizer" && !colors.has(0xfb1103))
      errors.push("Palette Optimizer changed a locked color");
    // Joined leaves are averages, so the picture keeps its overall tone. The
    // colors of the cube average near 128 and rounding to six of them, or two,
    // moves that by a few levels. Dropping the bright leaves moved it by 60.
    if (name === "Octree Quantize")
      for (let k = 0; k < 3; k++) {
        let sum = 0;
        for (let i = 0; i < 96 * 64; i++) sum += many(i % 96, Math.floor(i / 96))[k];
        const drift = meanOf(out, k) - sum / (96 * 64);
        if (Math.abs(drift) > 12) errors.push(`${name} (${limit}) moved channel ${k} by ${drift}`);
      }
  }

  // Later shades share cells of eight levels. Cutting them down to the start of a
  // cell turned these flat areas into 248 gray and [128, 56, 208].
  const flat = [134, 61, 215];
  const busy: Pixel = (x, y) => (y < 56 ? many(x, y) : x < 48 ? gray(255) : flat);
  for (const [name, options] of [
    ["Cluster Quantize", { colors: 64, cohesion: 0 }],
    ["Palette Optimizer", { colors: 64, background: [1, 2, 3] }],
  ] as const) {
    const out = await draw(name, 96, 64, busy, options);
    const [white, tone] = [0, 95].map((x) => [...out.slice(4 * (60 * 96 + x)).slice(0, 3)]);
    if (white.some((v) => v !== 255)) errors.push(`${name} turned white into ${white}`);
    if (tone.some((v, k) => Math.abs(v - flat[k]) > 1))
      errors.push(`${name} turned ${flat} into ${tone}`);
  }

  // A quarter of the pixels may be filled. The rest is the background.
  const out = await draw("Palette Optimizer", 64, 40, () => [20, 90, 160], { budget: 25 });
  let filled = 0;
  for (let i = 0; i < out.length; i += 4) filled += Number(packed(out, i) !== 0xffffff);
  if (filled !== 640) errors.push(`Palette Optimizer filled ${filled} of 640 pixels`);
}

/** Tone, keying and palette filters against answers worked out from their definitions. */
export async function runToneContracts(): Promise<CheckResult> {
  const errors: string[] = [];
  await checkTransfers(errors);
  await checkNeighborhoods(errors);
  await checkDithers(errors);
  await checkPalettes(errors);
  return errors.length ? { ok: false, reason: errors.join("; ") } : { ok: true };
}
