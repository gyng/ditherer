import { nearest, user } from "@gyng/ditherer-filters";

// With square dots and no channel offset, the fraction covered by ink
// is the square of the chosen tone. Allow only rasterization at the edge.
export function* halftoneSamples() {
  const ink = [24, 96, 208, 255];
  for (const {
    name,
    size,
    width = size,
    height = size,
    a,
    b,
    levels,
    linear,
    coverage,
    custom = false,
  } of [
    { name: "half-level", size: 6, a: 0, b: 255, levels: 2, linear: false, coverage: 1 },
    { name: "linear cutoff", size: 8, a: 63, b: 64, levels: 3, linear: true, coverage: 0 },
    { name: "large stripes", size: 64, a: 0, b: 255, levels: 1, linear: false, coverage: 0.25 },
    // Left cells reach the threshold. The remaining 31 columns have 15
    // white stripes, so neither right-hand cell can draw a dot.
    {
      name: "partial cells",
      size: 64,
      width: 95,
      height: 94,
      a: 0,
      b: 255,
      levels: 2,
      linear: false,
      coverage: 64 / 95,
    },
    {
      name: "large linear",
      size: 64,
      a: 0,
      b: 255,
      levels: 0,
      linear: true,
      coverage: (188 / 255) ** 2,
    },
    { name: "maximum cell", size: 512, a: 0, b: 254, levels: 255, linear: false, coverage: 0.25 },
    {
      name: "custom ink",
      size: 8,
      a: 100,
      b: 100,
      levels: 2,
      linear: false,
      coverage: 0,
      custom: true,
    },
    {
      name: "linear ink",
      size: 8,
      a: 100,
      b: 100,
      levels: 2,
      linear: true,
      coverage: 0,
      custom: true,
    },
  ]) {
    const input = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < input.length; i += 4) {
      const v = ((i >> 2) % width) % 2 === 0 ? a : b;
      input[i] = input[i + 1] = input[i + 2] = v;
      input[i + 3] = 255;
    }
    const palette = custom
      ? { ...user, options: { ...user.options, colors: [ink] } }
      : { ...nearest, options: { levels: 1 } };
    yield {
      name,
      width,
      height,
      input,
      linear,
      options: { size, squareDots: true, offset: 0, sizeMultiplier: 1, levels, palette },
      check(out: Uint8ClampedArray) {
        if (out.length !== input.length) return "missing pixels";
        if (custom) return out.some((v, i) => v !== ink[i % 4]) ? "outside the chosen ink" : null;
        let sum = 0;
        for (let i = 0; i < out.length; i += 4) sum += out[i];
        const fraction = sum / (255 * width * height);
        return Math.abs(fraction - coverage) > 0.02
          ? `expected coverage ${coverage}, got ${fraction}`
          : null;
      },
    };
  }
}
