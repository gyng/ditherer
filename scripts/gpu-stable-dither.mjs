// Compare all four integers per block, including the winning cost.
export async function stableDitherChecks() {
  const device = await import("/packages/ditherer-filters/src/gpu/device.ts");
  if (device.gpuUnavailable) throw Error("WebGPU unavailable before the motion checks");
  const { stableVectors } = await import("/packages/ditherer-filters/src/gpu/stableDither.ts");
  const { motionFieldTexture } =
    await import("/packages/ditherer-filters/src/utils/motionField.ts");
  const { readMotion } = await import("/packages/ditherer-filters/src/gl/motionSearch.ts");
  const noise = (width, height) => {
    let seed = 2591;
    return Uint8ClampedArray.from({ length: width * height * 4 }, (_, i) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return i % 4 === 3 ? 255 : seed >>> 24;
    });
  };
  const shift = (bytes, by) =>
    bytes.map((_, i) => bytes[(i + bytes.length + 4 * by) % bytes.length]);
  for (const [width, height] of [
    [1, 1],
    [17, 15],
    [131, 91],
    [192, 128],
  ]) {
    const image = noise(width, height);
    const stripe = image.map((_, i) => (i % 4 === 3 || ((i >> 2) % width) % 2 ? 255 : 0));
    for (const [previous, current] of [
      [image, image],
      [image, image.map((v, i) => (i % 4 === 3 ? v : 255 - v))],
      [image, shift(image, 3 + 2 * width)],
      [image, shift(image, -12)],
      // Stationary wins ties, then the first candidate in reading order.
      [new Uint8ClampedArray(image.length), new Uint8ClampedArray(image.length).fill(255)],
      [stripe, shift(stripe, 1)],
    ]) {
      const request = {
        width,
        height,
        previous,
        current,
        cellSize: 16,
        searchRadius: 12,
        mode: "LUMA",
      };
      const reference = readMotion(motionFieldTexture(request));
      // This forced comparison includes cold shader compilation on software.
      // Automatic playback skips the motion search on those adapters.
      const result = await stableVectors(request, device.fallbackAdapter ? 30000 : 5000);
      if (!result)
        throw Error(
          `No Stable Dither field at ${width}×${height}, unavailable=${device.gpuUnavailable}`,
        );
      if (
        !result ||
        !reference ||
        result.length !== reference.length ||
        reference.some((v, i) => v !== result[i])
      )
        throw Error(`Incorrect Stable Dither motion at ${width}×${height}`);
    }
  }
  const { runWorkerFilterRequest: run } =
    await import("/packages/ditherer-filters/src/workers/filterWorker.ts");
  const { computeChain } = await import("/packages/ditherer-filters/src/gpu/chain.ts");
  const { user, THEMES, getGLCtx } = await import("/packages/ditherer-filters/src/index.ts");
  const { filterIndex } = await import("/packages/ditherer-filters/src/filters/index.ts");
  const { serializeOptions } = await import("/src/utils/serializeOptions.ts");
  const step = (id, filterName, options = {}) => ({
    id,
    filterName,
    displayName: filterName,
    options: serializeOptions({ ...filterIndex[filterName].defaults, ...options }),
  });
  // Cross from WebGL to full compute and back with a held frame, a repeated
  // frame after changing a setting, a dropped frame and seeks in both directions.
  const size = { width: 131, height: 91 };
  const input = noise(size.width, size.height);
  const compare = (a, b, kind) => {
    if (!a || !b || a.byteLength !== b.byteLength) throw Error("Missing " + kind);
    const pixels = new Uint8Array(a),
      expected = new Uint8Array(b);
    const first = pixels.findIndex((v, i) => expected[i] !== v);
    if (first >= 0)
      throw Error(
        kind + " changed at " + first + " (" + pixels[first] + " vs " + expected[first] + ")",
      );
  };
  // Motion search leaves integer textures on GL. Neither an empty
  // depth buffer nor switching to brightness can sample one by mistake.
  const relight = (pixels, surface) => {
    const { width, height } = size;
    const canvas = new OffscreenCanvas(width, height);
    canvas.getContext("2d").putImageData(new ImageData(pixels, width, height), 0, 0);
    const filter = filterIndex.Relight;
    const lit = filter.func(canvas, { ...filter.defaults, surface });
    return lit.getContext("2d").getImageData(0, 0, width, height).data.buffer;
  };
  const dark = input.map((_, i) => (i % 4 === 3 ? 255 : 0));
  const { gl } = getGLCtx();
  for (const surface of ["SHAPE", "BRIGHTNESS"]) {
    const lamp = relight(input, surface);
    relight(dark, surface);
    const field = motionFieldTexture({
      ...size,
      current: input,
      previous: dark,
      cellSize: 16,
      searchRadius: 12,
      mode: "LUMA",
    });
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, field.tex);
    gl.activeTexture(gl.TEXTURE0);
    compare(relight(input, surface), lamp, "Relight " + surface + " after motion search");
  }

  for (const [test, settings] of [
    {},
    { pattern: "BAYER_8X8", scale: 3, hold: 0.7, stick: 0.5 },
    { pattern: "HATCH_4X4", scale: 2, hold: 1 },
    {
      pattern: "BAYER_4X4",
      scale: 2,
      palette: {
        ...user,
        options: { ...user.options, colors: THEMES.GAMEBOY, colorDistanceAlgorithm: "OKLAB" },
      },
    },
    { opticalFlow: true, temporalNoise: 0.5 },
  ].entries()) {
    const mixed = test === 0 && !device.fallbackAdapter;
    const history = [{}, {}];
    for (const [draw, frameIndex] of [0, 1, 2, 3, 3, 4, 5, 6, 8, 12, 13, 2, 3].entries()) {
      const imageData = shift(input, frameIndex * (size.width + 3)).map((v, i) =>
        i % 4 === 3 ? v : Math.min(255, v + (draw % 4)),
      ).buffer;
      let reference;
      for (let side = 0; side < 2; side++) {
        const req = {
          ...size,
          frameIndex,
          imageData,
          webglAcceleration: true,
          wasmAcceleration: true,
          isAnimating: draw !== 6,
          stepOutputs: draw % 3 === 1,
          hasVideoInput: true,
          convertGrayscale: false,
          linearize: !!(test % 2),
          degaussFrame: -2147483648,
          prevInputs: history[side],
          prevOutputs: {},
          emaMaps: {},
          chain: [
            step("first", mixed ? "Relight" : "Flip"),
            {
              ...step("dots", "Stable Dither", { ...settings, ...(draw === 4 ? { hold: 0 } : {}) }),
              place: 112 + side,
            },
          ],
        };
        // Force split replays even on adapters where Automatic stays on GL.
        const compute = async (trial = false) => {
          if (!mixed) return computeChain(req, trial);
          const [first, dots] = req.chain;
          const lit = await run({ ...req, chain: [first] });
          return computeChain({ ...req, imageData: lit.imageData, chain: [dots] }, trial);
        };
        const traditional = !side || [0, 3, 5, 7, 10].includes(draw);
        const result = traditional ? await run(req) : await compute();
        const label = "Stable Dither test " + test + " draw " + draw;
        if (!result) throw Error(label + " unavailable");
        history[side] = result.prevInputs;
        if (!side) {
          reference = result;
          continue;
        }
        compare(result.prevInputs.dots, reference.prevInputs.dots, label + " previous source");
        compare(result.imageData, reference.imageData, label + " output");
        if (req.stepOutputs)
          compare(
            result.prevOutputs.dots.imageData,
            reference.prevOutputs.dots.imageData,
            label + " intermediate",
          );
        if (traditional) {
          const trial = await compute(true);
          compare(trial?.imageData, reference.imageData, label + " trial");
        }
      }
    }
  }
  console.log(
    "bench: Stable Dither matched GL across 65 changing frames and 25 discarded compute trials",
  );
  const { fallbackAdapter } = await import("/packages/ditherer-filters/src/gpu/device.ts");
  if (fallbackAdapter) return;

  // Use separate entry slots for the reference and automatic runs. Both
  // advance exactly once even when a frame repeats, pauses or switches GPU.
  const { workerRPC, disposeFilterWorker } =
    await import("/packages/ditherer-filters/src/workers/workerRPC.ts");
  const width = 321,
    height = 221;
  const base = noise(width, height);
  const dim = base.map((v, i) => (i % 4 === 3 ? 255 : v >> 6));
  const times = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 12, 17, 18, 19, 20, 21, 3, 5, 6];
  let assisted = 0,
    complete = 0,
    split = 0;
  async function playback(first, dots) {
    const mixed = first.filterName === "Relight";
    const history = [{}, {}];
    for (const [i, frameIndex] of times.entries()) {
      // A replacement worker can receive an input from the editor but
      // must not try to recover carried offsets from missing textures.
      if (i === 18) disposeFilterWorker();
      const frames = [];
      for (let side = 0; side < 2; side++) {
        const imageData = shift(mixed && i < 10 ? dim : base, i * (width + 3)).buffer;
        const webgpu = !!side && i !== 17;
        const result = await workerRPC(
          {
            width,
            height,
            imageData,
            frameIndex,
            webgpu,
            chain: [first, { ...dots, place: 10 + side, previewSize: 64 }],
            prevInputs: history[side],
            prevOutputs: {},
            emaMaps: {},
            hasVideoInput: true,
            isAnimating: i !== 15,
            stepOutputs: false,
            webglAcceleration: true,
            wasmAcceleration: true,
            convertGrayscale: false,
            linearize: true,
            degaussFrame: -1,
          },
          [imageData, ...Object.values(history[side])],
        );
        history[side] = result.prevInputs;
        frames.push([result.imageData, result.prevInputs.dots, result.previews?.dots?.imageData]);
        if (result.stepTimes[0].backend === "WebGPU") {
          if (!webgpu || mixed) throw Error("Unexpected WebGPU prefix in " + first.filterName);
          complete++;
        }
        if (result.stepTimes[1].backend === "WebGPU") {
          if (!webgpu || !mixed) throw Error("Unexpected split Stable Dither frame");
          split++;
        } else if (result.stepTimes[1].backend?.startsWith("WebGPU")) {
          if (!webgpu || [0, 13, 14, 15, 18, 19].includes(i))
            throw Error("Incorrect Stable Dither motion on frame " + i);
          assisted++;
        }
      }
      for (const [j, expected] of frames[0].entries()) {
        const result = new Uint8Array(frames[1][j]);
        // The packed WebGPU thumbnail rounds filtered samples to nearest
        // instead of dropping the low bits as the canvas does. Full frames,
        // inputs and alpha must still match exactly.
        if (
          !expected?.byteLength ||
          result.length !== expected.byteLength ||
          new Uint8Array(expected).some(
            (v, k) => Math.abs(result[k] - v) > (j === 2 && k % 4 !== 3 ? 1 : 0),
          )
        )
          throw Error(
            "Stable Dither changed " + ["output", "input", "preview"][j] + " on frame " + i,
          );
      }
    }
  }
  try {
    await playback(step("first", "Flip"), step("dots", "Stable Dither"));
    // Lantern Dungeon keeps Relight on GL. The final dither can switch
    // independently, including after a dim opening gives way to detail.
    await playback(
      step("first", "Relight", { second: false, ambient: 0.06 }),
      step("dots", "Stable Dither", {
        pattern: "BAYER_4X4",
        scale: 2,
        palette: { ...user, options: { ...user.options, colors: THEMES.ENDESGA_32 } },
      }),
    );
    console.log(
      "bench: Stable Dither matched all playback frames,",
      split,
      "split frames,",
      assisted,
      "hybrid searches and",
      complete,
      "complete frames on WebGPU",
    );
  } finally {
    disposeFilterWorker();
  }
}
