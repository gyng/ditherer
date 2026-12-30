// A linear ramp encodes the original coordinates in red and green. Check
// those coordinates directly, independently of which renderer Auto prefers.
export async function distortContracts() {
  const { filterIndex } = await import("/packages/ditherer-filters/src/filters/index.ts");
  const { computeChain } = await import("/packages/ditherer-filters/src/gpu/chain.ts");
  const { runWorkerFilterRequest } =
    await import("/packages/ditherer-filters/src/workers/filterWorker.ts");
  const { serializeOptions } = await import("/src/utils/serializeOptions.ts");
  const width = 48,
    height = 32;
  const image = (pixel) =>
    Uint8ClampedArray.from(
      { length: width * height * 4 },
      (_, i) => pixel((i >> 2) % width, Math.floor((i >> 2) / width))[i % 4],
    );
  const ramp = (x, y) => [10 + 5 * x, 12 + 7 * y, 43 + 3 * x + y, 255];
  const source = image(ramp);
  const errors = [];
  let count = 0;
  async function check(steps, expected, input = source, tolerance = 0, glOnly = false) {
    const chain = steps.map(([name, options], i) => ({
      id: String(i),
      filterName: name,
      displayName: name,
      options: serializeOptions({ ...filterIndex[name].defaults, ...options }),
    }));
    const tag = JSON.stringify(steps);
    const request = {
      chain,
      width,
      height,
      imageData: input.buffer,
      linearize: false,
      frameIndex: 0,
      isAnimating: false,
      stepOutputs: false,
      prevInputs: {},
      prevOutputs: {},
      emaMaps: {},
      webglAcceleration: true,
      wasmAcceleration: false,
      degaussFrame: -2147483648,
    };
    for (const backend of glOnly ? ["GL"] : ["GL", "WebGPU"]) {
      const result =
        backend === "GL" ? await runWorkerFilterRequest(request) : await computeChain(request);
      if (!result?.imageData) throw Error(backend + " declined " + tag);
      const pixels = new Uint8ClampedArray(result.imageData);
      const mismatch =
        typeof expected === "function"
          ? pixels.findIndex((v, i) => !expected(v, i))
          : expected.findIndex((v, i) => Math.abs(pixels[i] - v) > tolerance);
      if (mismatch !== -1)
        errors.push(backend + " " + tag + " byte " + mismatch + " got " + pixels[mismatch]);
      count++;
    }
  }
  for (const step of [
    ["Pinch", { strength: 0 }],
    ["Spherize", { strength: 0 }],
    ["Lens distortion", { k1: 0, k2: 0, zoom: 1 }],
    ["Ripple", { amplitude: 0 }],
    ["Swirl", { angle: 0 }],
    ["Wave", { amplitudeX: 0, amplitudeY: 0 }],
    ["Liquify", { strength: 0 }],
    ["Chromatic aberration", { strength: 0 }],
    ["Möbius", { bRe: 0, cRe: 0 }],
    ["Transform", { zoom: 1 }],
  ])
    await check([step], source);
  await check(
    [
      ["Flip", { mode: "HORIZONTAL" }],
      ["Rotate", { angle: 180 }],
    ],
    image((x, y) => ramp(x, height - 1 - y)),
  );
  await check(
    [["Mirror", { mode: "BOTH" }]],
    image((x, y) => ramp(Math.min(x, width - 1 - x), Math.min(y, height - 1 - y))),
  );
  // Pan right by a quarter-width. The newly exposed left edge has three
  // distinct sampling rules, including reflection about the pixel border.
  for (const edges of ["Mirror", "Repeat", "Stretch"]) {
    await check(
      [["Transform", { zoom: 1, panX: 0.25, edges }]],
      image((x, y) => {
        const q = x - width / 4;
        return ramp(
          q >= 0 ? q : edges === "Repeat" ? q + width : edges === "Mirror" ? -1 - q : 0,
          y,
        );
      }),
    );
  }
  // A one-pixel translation at the middle of a five-level-per-pixel ramp.
  const gray = image((x) => [5 * x, 5 * x, 5 * x, 255]);
  await check(
    [["Liquify", { strength: 51, smoothness: 2, direction: 0 }]],
    (v, i) => {
      const x = (i >> 2) % width;
      return i % 4 === 3 ? v === 255 : x < 4 || x >= width - 4 || Math.abs(v - 5 * (x - 1)) <= 1;
    },
    gray,
  );
  for (const warpSource of ["RAW", "BLURRED"]) {
    await check(
      [["Displace", { warpSource, direction: "X", strength: 51, blurRadius: 3 }]],
      image((x) => {
        const q = Math.max(0, Math.min(width - 1, 2 * x - 25.5)) * 5;
        return [q, q, q, 255];
      }),
      gray,
      1,
    );
  }
  // The seam starts at column zero, even on a diagonal. atan rounding
  // must not select the opposite edge. Both half-turns agree at the seam.
  for (const angle of [45, 180, -180]) {
    await check(
      [["Polar Transform", { angle }]],
      image((x, y) => {
        const dx = x - width / 2,
          dy = y - height / 2,
          r = Math.hypot(dx, dy);
        if (r > height / 2) return [0, 0, 0, 255];
        const turns = r === 0 ? 0 : Math.atan2(dy, dx) / (Math.PI * 2) - angle / 360;
        return ramp((turns - Math.floor(turns)) * (width - 1), (2 * r * (height - 1)) / height);
      }),
      source,
      1,
    );
  }
  // Mode 7 quantizes its sky internally before applying the output palette.
  // Nonidentity palettes use the fallback shader on the worker.
  const palette = { ...filterIndex["Mode 7"].defaults.palette, options: { levels: 2 } };
  await check(
    [["Mode 7", { fly: false, pitch: 0, horizon: 0.5, palette }]],
    (v) => v === 0 || v === 255,
    source,
    0,
    true,
  );
  if (errors.length) throw Error("Distort contracts: " + errors.join(", "));
  console.log("bench: Distort landmarks, edges and palettes passed", count);
}
