// Compute on the real device, independently of the renderer selected for playback.
export async function diffusionKernelChecks() {
  const { computeChain } = await import("/packages/ditherer-filters/src/gpu/chain.ts");
  const { filterIndex } = await import("/packages/ditherer-filters/src/filters/index.ts");
  const { createPalette, THEMES } = await import("/packages/ditherer-filters/src/palettes/user.ts");
  const { serializeOptions } = await import("/src/utils/serializeOptions.ts");
  // Independent forward scatter. One complete tile has neither neighbours
  // outside the frame nor an earlier tile that could have contributed error.
  const kernel = (divisor, origin, ...taps) => ({ divisor, origin, taps });
  const kernels = {
    "Floyd-Steinberg": kernel(16, 1, [0, 0, 7], [3, 5, 1]),
    "False Floyd-Steinberg": kernel(8, 0, [0, 3], [3, 2]),
    Sierra: kernel(32, 2, [0, 0, 0, 5, 3], [2, 4, 5, 4, 2], [0, 2, 3, 2]),
    "Sierra 2-row": kernel(16, 2, [0, 0, 0, 4, 3], [1, 2, 3, 2, 1]),
    "Sierra lite": kernel(4, 1, [0, 0, 2], [1, 1]),
    Atkinson: kernel(8, 1, [0, 0, 1, 1], [1, 1, 1], [0, 1]),
    Jarvis: kernel(48, 2, [0, 0, 0, 7, 5], [3, 5, 7, 5, 3], [1, 3, 5, 3, 1]),
    Stucki: kernel(42, 2, [0, 0, 0, 8, 4], [2, 4, 8, 4, 2], [1, 2, 4, 2, 1]),
    Burkes: kernel(32, 2, [0, 0, 0, 8, 4], [2, 4, 8, 4, 2]),
  };
  const size = 16;
  const input = Uint8Array.from({ length: size * size * 4 }, (_, i) =>
    i % 4 === 3 ? 255 : ((i * 109) ^ (i >> 2)) & 255,
  );
  const light = (n) => (n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4);
  const display = (n) =>
    Math.round(
      255 * Math.min(1, Math.max(0, n <= 0.0031308 ? 12.92 * n : 1.055 * n ** (1 / 2.4) - 0.055)),
    );
  function match([r, g, b], colors) {
    let best;
    let score = Infinity;
    for (const rgb of colors) {
      const red = (r + rgb[0]) / 512;
      const d =
        (2 + red) * (r - rgb[0]) ** 2 +
        4 * (g - rgb[1]) ** 2 +
        (2 + 255 / 256 - red) * (b - rgb[2]) ** 2;
      if (d < score) {
        score = d;
        best = rgb;
      }
    }
    return best;
  }
  function expected(name, serpentine, vertical, linearize, pixels = input, colors) {
    const { divisor, origin, taps } = kernels[name];
    const result = pixels.slice();
    const working = (n) => (linearize ? light(n / 255) : n / 255);
    const value = Float64Array.from(pixels, working);
    const threshold = linearize ? light(0.5) : 0.5;
    const offset = (x, y) => (vertical ? x * size + y : y * size + x) * 4;
    for (let y = 0; y < size; y++) {
      const dx = serpentine && y % 2 ? -1 : 1;
      for (let x = dx < 0 ? size - 1 : 0; x >= 0 && x < size; x += dx) {
        const at = offset(x, y);
        const ink =
          colors &&
          match(value.slice(at, at + 3).map(linearize ? display : (n) => n * 255), colors);
        for (let c = 0; c < 3; c++) {
          result[at + c] = ink ? ink[c] : Number(value[at + c] >= threshold) * 255;
          const err = Math.max(-1, Math.min(1, value[at + c] - working(result[at + c])));
          for (const [row, weights] of taps.entries())
            for (const [col, weight] of weights.entries()) {
              const target = x + (col - origin) * dx;
              if (target >= 0 && target < size && y + row < size)
                value[offset(target, y + row) + c] += (err * weight) / divisor;
            }
        }
      }
    }
    return result;
  }
  const errors = [];
  async function check(name, settings, linearize, data, reference, tag) {
    const width = Math.sqrt(data.length / 4);
    const result = await computeChain({
      width,
      height: width,
      linearize,
      chain: [
        {
          id: "kernel",
          filterName: name,
          displayName: name,
          options: serializeOptions({ ...filterIndex[name].defaults, ...settings }),
        },
      ],
      imageData: data.buffer,
      frameIndex: 1,
      isAnimating: true,
      hasVideoInput: true,
      stepOutputs: false,
      webglAcceleration: true,
      wasmAcceleration: false,
      prevInputs: {},
      prevOutputs: {},
      emaMaps: {},
      degaussFrame: -2147483648,
    });
    if (!result) errors.push(name + " " + tag + " declined");
    else if (reference) {
      const actual = new Uint8Array(result.imageData);
      const i = reference.findIndex((value, j) => actual[j] !== value);
      if (i !== -1)
        errors.push(
          name + " " + tag + " byte " + i + " expected " + reference[i] + " got " + actual[i],
        );
    }
    return result && new Uint8Array(result.imageData);
  }
  for (const name in kernels)
    for (const serpentine of [false, true]) {
      for (const vertical of [false, true]) {
        const scanOrder = vertical ? "VERTICAL" : "HORIZONTAL";
        const linearize = vertical;
        await check(
          name,
          { serpentine, scanOrder },
          linearize,
          input,
          expected(name, serpentine, vertical, linearize),
          scanOrder + (serpentine ? " serpentine" : " forward"),
        );
      }
    }
  const colors = THEMES.CGA_NTSC;
  const palette = createPalette(colors);
  for (const levels of [15, 51, 67]) {
    // 7/14, 25/50 and 33/66 are all 127.5 in byte space. A half-step must
    // round up before computing the error carried to the next pixel.
    const swatches = Uint8Array.from(input, (_, i) =>
      i % 4 === 3 ? 255 : Math.round(((i % levels) * 255) / (levels - 1)),
    );
    const nearest = { ...filterIndex["Floyd-Steinberg"].defaults.palette, options: { levels } };
    for (const linear of [false, true])
      await check(
        "Floyd-Steinberg",
        { palette: nearest },
        linear,
        swatches,
        swatches,
        levels + (linear ? " levels linear" : " levels sRGB"),
      );
  }
  // A tie spanning two overlapping groups must keep the earlier ink.
  // Alternate which side is earlier so a tiny conversion bias is visible.
  for (const bias of [-1, 1]) {
    const first = [17, 17 + bias, 17, 255];
    const second = [17, 17 - bias, 17, 255];
    const odd = createPalette([
      [0, 0, 0, 255],
      [255, 255, 255, 255],
      first,
      ...colors.slice(1, 8),
      second,
    ]);
    const center = Uint8Array.from(input, (_, i) => (i % 4 === 3 ? 255 : i < 4 ? 17 : 0));
    const tied = center.slice();
    tied.set(first);
    for (const colorDistanceAlgorithm of ["RGB", "RGB_APPROX"]) {
      const p = { ...odd, options: { ...odd.options, colorDistanceAlgorithm } };
      for (const linear of [false, true])
        await check(
          "Floyd-Steinberg",
          { palette: p },
          linear,
          center,
          tied,
          colorDistanceAlgorithm + " tie",
        );
    }
  }
  // A mosaic of exact source swatches has zero quantization error at
  // every pixel, including the edges of the frame and internal joins.
  const tiles = Uint8Array.from(
    { length: 65 * 65 * 4 },
    (_, i) => colors[((i >> 2) * 7) % colors.length][i % 4],
  );
  // A cyan strip outside the palette's gamut feeds a neutral region.
  // Transmit signed error, limiting each component to one working range.
  const strip = Uint8Array.from(
    input,
    (_, i) => (i < 3 * size * 4 ? [0, 250, 250, 255] : [176, 148, 138, 255])[i % 4],
  );
  for (const linear of [false, true]) {
    await check(
      "Floyd-Steinberg",
      { palette },
      linear,
      tiles,
      tiles,
      linear ? "linear swatches" : "sRGB swatches",
    );
    await check(
      "Floyd-Steinberg",
      { palette },
      linear,
      strip,
      expected("Floyd-Steinberg", true, false, linear, strip, colors),
      linear ? "linear strip" : "sRGB strip",
    );
  }
  // A larger patch can hit the limit in many consecutive rows. An
  // out-of-gamut patch must neither stain the next region nor disable
  // an otherwise safe video draw merely for exceeding the palette.
  const side = 96;
  const scene = Uint8Array.from({ length: side * side * 4 }, (_, i) => {
    const x = (i >> 2) % side;
    const y = Math.floor(i / 4 / side);
    return (
      x >= 16 && x < 80 && y < 48 ? [0, 250, 250, 255] : [160 + (x & 31), 140 + (y & 15), 138, 255]
    )[i % 4];
  });
  const output = await check("Floyd-Steinberg", { palette }, true, scene, null, "CGA patch");
  if (output) {
    const drift = [0, 0, 0];
    for (let i = 64 * side * 4; i < output.length; i += 4)
      for (let c = 0; c < 3; c++)
        drift[c] += light(output[i + c] / 255) - light(scene[i + c] / 255);
    if (drift.some((n) => Math.abs(n) > 32 * side * (3 / 255)))
      errors.push("CGA color carried past the patch");
  }
  // A flat tint should not reveal the 16-pixel grid. Average each
  // column phase over the interior so real edges cannot bias the result.
  const width = 224;
  const tint = Uint8Array.from({ length: width * width * 4 }, (_, i) => [31, 123, 139, 255][i % 4]);
  for (const linear of [false, true]) {
    const flat = await check("Floyd-Steinberg", { palette }, linear, tint, null, "CGA fill");
    if (!flat) continue;
    for (let c = 0; c < 3; c++) {
      const columns = Array(16).fill(0);
      for (let y = 16; y < width - 16; y++)
        for (let x = 16; x < width - 16; x++) columns[x % 16] += flat[4 * (y * width + x) + c];
      const range = ((Math.max(...columns) - Math.min(...columns)) * 16) / (width - 32) ** 2;
      if (range > 20)
        errors.push("CGA fill varies by " + range.toFixed(1) + " levels across columns");
    }
  }
  if (errors.length) throw Error("Diffusion kernels: " + errors.join(", "));
  console.log("bench: independent diffusion kernel checks passed");
}
