import { filterIndex, nearest, user } from "@gyng/ditherer-filters";
import { canvasPixels } from "../fixtures";
import type { CheckResult, FilterLike } from "../types";

// A flat field lets us count the exact area of a tile and measure the
// probability of a random choice without comparing two implementations.
function field(
  name: string,
  gray: number,
  options: Record<string, unknown>,
  width = 128,
  height = 64,
) {
  const input = document.createElement("canvas");
  input.width = width;
  input.height = height;
  const ctx = input.getContext("2d")!;
  ctx.fillStyle = `rgb(${gray}, ${gray}, ${gray})`;
  ctx.fillRect(0, 0, input.width, input.height);
  const filter = filterIndex[name] as FilterLike;
  const pixels = canvasPixels(
    filter.func(input, {
      ...filter.defaults,
      _webglAcceleration: true,
      ...options,
    }) as HTMLCanvasElement,
  );
  if (!pixels) throw new Error(`${name} readback failed`);
  return pixels;
}

const lit = (pixels: Uint8ClampedArray) =>
  pixels.reduce((total, value, i) => total + Number(i % 4 === 0 && value === 255), 0) /
  (pixels.length / 4);

// Extra reds are all farther from 150 gray than white in sRGB or black
// in linear light. A change of renderer must not change the metric.
export function runQuantizeTransfer(): CheckResult {
  const black = [0, 0, 0, 255],
    white = [255, 255, 255, 255];
  const red = Array.from({ length: 255 }, (_, i) => [255, i >> 4, i % 16, 255]);
  for (const colorDistanceAlgorithm of ["RGB", "RGB_APPROX"]) {
    for (const count of [64, 65, 256, 257]) {
      const colors = [black, white, ...red.slice(0, count - 2)];
      for (const linear of [false, true]) {
        const pixels = field(
          "Quantize",
          150,
          {
            palette: { ...user, options: { colors, colorDistanceAlgorithm } },
            _linearize: linear,
          },
          4,
          2,
        );
        if (pixels.some((v, i) => v !== (i % 4 === 3 || !linear ? 255 : 0)))
          return {
            ok: false,
            reason: `Quantize ${colorDistanceAlgorithm} at ${count} inks, linear=${linear}`,
          };
      }
    }
    const pixels = field(
      "Quantize",
      150,
      {
        palette: {
          ...user,
          options: { colors: [...red, black, [150, 150, 150, 255]], colorDistanceAlgorithm },
        },
        _linearize: true,
      },
      4,
      2,
    );
    if (pixels.some((v, i) => v !== (i % 4 === 3 ? 255 : 150)))
      return { ok: false, reason: `Quantize ${colorDistanceAlgorithm} lost the last ink` };
  }
  return { ok: true };
}

export function runNoiseTones(): CheckResult {
  // For symmetric triangular thresholds the lower half has density 4t.
  // Thus the chance of white is 2t² for both two levels and a two-ink list.
  const gray = 64;
  const expected = 2 * (gray / 255) ** 2;
  const inks = {
    ...user,
    options: {
      colors: [
        [0, 0, 0, 255],
        [255, 255, 255, 255],
      ],
    },
  };
  for (const palette of [nearest, inks]) {
    const fraction = lit(field("Triangle dither", gray, { palette, seed: 42 }));
    if (Math.abs(fraction - expected) > 0.02)
      return {
        ok: false,
        reason: `Triangle dither with ${palette.name} lit ${fraction}, expected ${expected}`,
      };
  }
  // Shape the encoded tone before converting its desired brightness to
  // an area. Linearizing the source before the CDF gives half the light.
  const light = (v: number) => ((v / 255 + 0.055) / 1.055) ** 2.4;
  for (const [lo, hi] of [
    [0, 255],
    [64, 224],
  ]) {
    const t = (160 - lo) / (hi - lo);
    const tone = lo + (hi - lo) * (1 - 2 * (1 - t) ** 2);
    const share = (light(tone) - (lo ? light(lo) : 0)) / (light(hi) - (lo ? light(lo) : 0));
    const pair = { ...user, options: { colors: [lo, hi].map((v) => [v, v, v, 255]) } };
    for (const palette of lo ? [pair] : [nearest, pair]) {
      const pixels = field("Triangle dither", 160, { palette, seed: 42, _linearize: true });
      const upper = pixels.reduce((n, v, i) => n + Number(i % 4 === 0 && v === hi), 0);
      if (Math.abs(upper / (pixels.length / 4) - share) > 0.02)
        return { ok: false, reason: `Triangle dither shifted light between ${lo} and ${hi}` };
    }
  }
  // Each seed has a threshold within 10⁻⁶ of one on this small field.
  for (const [name, options] of [
    ["Random", { _frameIndex: 5, _webglAcceleration: false }],
    ["Random", { _frameIndex: 29 }],
    ["Triangle dither", { seed: 10 }],
  ] as const) {
    for (const gray of [0, 255]) {
      const pixels = field(name, gray, options);
      if (pixels.some((v, i) => v !== (i % 4 === 3 ? 255 : gray)))
        return { ok: false, reason: `${name} added noise to pure ${gray}` };
    }
    const single = field(name, 255, {
      ...options,
      palette: { ...nearest, options: { levels: 1 } },
    });
    if (single.some((v, i) => i % 4 !== 3 && v !== 0))
      return { ok: false, reason: `${name} ignored a one-level palette` };
  }
  return { ok: true };
}

export function runOrderedTones(): CheckResult {
  for (const name of [
    "Ordered",
    "Stable Dither",
    "Random",
    "Triangle dither",
    "Posterize Dither",
  ]) {
    for (const linear of [false, true]) {
      const settings =
        name === "Posterize Dither"
          ? { levelsR: 7, levelsG: 7, levelsB: 7, matrixSize: "8x8" }
          : { palette: { ...nearest, options: { levels: 7 } } };
      const pixels = field(name, 43, {
        ...settings,
        thresholdMap: "BAYER_16X16",
        _linearize: linear,
      });
      if (pixels.some((v, i) => v !== (i % 4 === 3 ? 255 : 43)))
        return {
          ok: false,
          reason: `${name} added dots to an exact 7-level ink, linear=${linear}`,
        };
    }
    for (const [levels, gray, lower, upper] of [
      [7, 42, 0, 43],
      [15, 127, 109, 128],
      [51, 127, 122, 128],
    ]) {
      if (name === "Posterize Dither" && levels > 16) continue;
      const settings =
        name === "Posterize Dither"
          ? { levelsR: levels, levelsG: levels, levelsB: levels }
          : { palette: { ...nearest, options: { levels } } };
      const pixels = field(name, gray, settings);
      if (
        !pixels.includes(upper) ||
        pixels.some((v, i) => i % 4 !== 3 && v !== lower && v !== upper)
      )
        return {
          ok: false,
          reason: `${name} picked a byte outside [${lower}, ${upper}] at ${levels} levels`,
        };
    }
  }
  // The saved Classic polarity intentionally promotes a threshold-zero tie.
  for (const _linearize of [false, true]) {
    const pixels = field("Ordered", 0, {
      _linearize,
      thresholdMap: "BAYER_4X4",
      thresholdPolarity: "CLASSIC",
    });
    if (lit(pixels) !== 1 / 16)
      return { ok: false, reason: "Ordered lost its classic bright polarity" };
    // 213 rounds down by more than half a float16 step on Metal.
    const inks = { ...user, options: { colors: [211, 213].map((v) => [v, v, v, 255]) } };
    for (const palette of [{ ...nearest, options: { levels: 7 } }, inks]) {
      const held = field("Stable Dither", 213, { _linearize, palette });
      if (held.some((v, i) => v !== (i % 4 === 3 ? 255 : 213)))
        return { ok: false, reason: `Stable Dither shifted a bright ${palette.name} ink` };
    }
  }
  // All four levels are representable. Gamma correction changes the mixing
  // weights between them, never a level that is already in the palette.
  for (const name of ["Ordered", "Stable Dither"]) {
    for (const [levels, gray] of [
      [1, 255],
      [4, 85],
      [4, 170],
      [17, 255],
      [256, 35],
    ]) {
      const palette = { ...nearest, options: { levels } };
      const pixels = field(name, gray, { palette, _linearize: true, thresholdMap: "BAYER_8X8" });
      if (pixels.some((v, i) => i % 4 !== 3 && v !== (levels === 1 ? 0 : gray)))
        return {
          ok: false,
          reason: `${name} got gray ${gray} wrong at ${levels} levels in linear light`,
        };
    }
  }
  for (const [pattern, ranks] of [
    ["DIAGONAL", 8],
    ["BAYER_8X8", 64],
    ["BAYER_16X16", 256],
  ] as const) {
    for (const gray of [1, 64, 128, 254]) {
      const fraction = lit(field("Threshold Map", gray, { pattern }));
      const expected = Math.round((gray / 255) * ranks) / ranks;
      if (fraction !== expected)
        return {
          ok: false,
          reason: `${pattern} lit ${fraction} at gray ${gray}, expected ${expected}`,
        };
    }
  }
  return { ok: true };
}
