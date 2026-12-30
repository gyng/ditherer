// Exercise the same serialized palette settings as a worker, including colors on
// either side of ties where a one-byte change can select a different ink.
export async function paletteChecks() {
  const { runWorkerFilterRequest: run } =
    await import("/packages/ditherer-filters/src/workers/filterWorker.ts");
  const { computeChain, planChain } = await import("/packages/ditherer-filters/src/gpu/chain.ts");
  const { filterIndex } = await import("/packages/ditherer-filters/src/filters/index.ts");
  const { THEMES } = await import("/packages/ditherer-filters/src/palettes/user.ts");
  const { nearest, user, serializePalette } =
    await import("/packages/ditherer-filters/src/palettes/index.ts");
  const palette = (colors, colorDistanceAlgorithm) =>
    serializePalette({ ...user, options: { colors, colorDistanceAlgorithm } });
  const levels = (levels) => serializePalette({ ...nearest, options: { levels } });
  function step(name, options, id = "0") {
    const opts = { ...filterIndex[name].defaults, ...options };
    if (opts.palette && !opts.palette._serialized) opts.palette = serializePalette(opts.palette);
    return { id, filterName: name, displayName: name, options: opts };
  }
  const width = 137,
    height = 79;
  let seed = 2591;
  const imageData = Uint8Array.from({ length: width * height * 4 }, (_, i) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return i % 4 === 3 ? 255 : i < 1024 ? i >> 2 : seed >>> 24;
  }).buffer;
  const request = {
    width,
    height,
    imageData,
    webglAcceleration: true,
    wasmAcceleration: true,
    frameIndex: 3,
    isAnimating: true,
    stepOutputs: true,
    prevInputs: {},
    prevOutputs: {},
    emaMaps: {},
    degaussFrame: -1,
  };
  let count = 0;
  async function field(name, gray, settings, linearize) {
    const frame = await computeChain({
      ...request,
      hasVideoInput: true,
      frameIndex: 0,
      imageData: new Uint8Array(imageData).map((_, i) => (i % 4 === 3 ? 255 : gray)).buffer,
      chain: [step(name, settings)],
      linearize,
    });
    if (!frame) throw Error(name + " field unavailable");
    count++;
    return new Uint8Array(frame.imageData);
  }
  for (const linearize of [false, true]) {
    // Byte 43 is already a legal ink. No pixel should pick 85 instead.
    for (const name of [
      "Random",
      "Triangle dither",
      "Ordered",
      "Stable Dither",
      "Posterize Dither",
    ]) {
      const settings =
        name === "Posterize Dither"
          ? { levelsR: 7, levelsG: 7, levelsB: 7, matrixSize: "8x8" }
          : { palette: levels(7), thresholdMap: "BAYER_16X16" };
      const pixels = await field(name, 43, settings, linearize);
      if (pixels.some((v, i) => v !== (i % 4 === 3 ? 255 : 43)))
        throw Error(name + " added noise to an exact 7-level ink");
    }
    const grays = [0, 255].map((v) => [v, v, v, 255]);
    const white = await field(
      "Ordered",
      255,
      { palette: levels(17), thresholdMap: "BAYER_8X8" },
      linearize,
    );
    if (white.some((v) => v !== 255)) throw Error("Ordered darkened an exact white threshold tie");
    const bright = [211, 213].map((v) => [v, v, v, 255]);
    for (const inks of [levels(7), palette(bright, "RGB")]) {
      const pixels = await field("Stable Dither", 213, { palette: inks }, linearize);
      if (pixels.some((v, i) => v !== (i % 4 === 3 ? 255 : 213)))
        throw Error("Stable Dither added noise to an exact bright ink");
    }
    const reds = Array.from({ length: 63 }, (_, i) => [255, i >> 4, i % 16, 255]);
    for (const algorithm of ["RGB", "RGB_APPROX"]) {
      const palette65 = palette([...grays, ...reds], algorithm);
      const pixels = await field("Quantize", 150, { palette: palette65 }, linearize);
      if (pixels.some((v, i) => v !== (i % 4 === 3 || !linearize ? 255 : 0)))
        throw Error("Quantize changed " + algorithm + " distance above 64 inks");
    }
    const tone = 1 - 2 * (1 - 160 / 255) ** 2;
    const expected = linearize ? ((tone + 0.055) / 1.055) ** 2.4 : tone;
    for (const inks of [levels(2), palette(grays, "RGB")]) {
      const pixels = await field("Triangle dither", 160, { palette: inks }, linearize);
      const lit = pixels.reduce((n, v, i) => n + Number(i % 4 === 0 && v === 255), 0);
      if (Math.abs(lit / (width * height) - expected) > 0.02)
        throw Error("Triangle dither shifted tone with " + inks.name);
    }
  }
  for (const n of [1, 15, 67]) {
    const allowed = new Set(
      Array.from({ length: n }, (_, i) => Math.round((255 * i) / Math.max(1, n - 1))),
    );
    const gpu = await computeChain({
      ...request,
      linearize: false,
      chain: [step("Scanline", { palette: levels(n) })],
    });
    if (
      !gpu ||
      new Uint8Array(gpu.imageData).some((v, i) => (i % 4 === 3 ? v !== 255 : !allowed.has(v)))
    )
      throw Error("Scanline used an unavailable ink or changed alpha at " + n + " levels");
    count++;
  }
  async function compare(label, req, tolerance = 0) {
    const ref = await run(req);
    const gpu = await computeChain(req);
    const tag = label + (req.linearize ? " linear" : " sRGB");
    if (!gpu || gpu.imageData.byteLength !== ref.imageData.byteLength)
      throw Error(tag + " unavailable");
    const actual = new Uint8Array(gpu.imageData);
    const expected = new Uint8Array(ref.imageData);
    for (let i = 0; i < actual.length; i++) {
      if (Math.abs(actual[i] - expected[i]) > (i % 4 === 3 ? 0 : tolerance))
        throw Error(tag + " byte " + i + ": " + actual[i] + " instead of " + expected[i]);
    }
    count++;
  }
  const ordered = {
    thresholdMap: "BAYER_4X4",
    thresholdMapScaleX: 2,
    thresholdMapScaleY: 3,
    temporalPhases: 7,
  };
  // The last search group can overlap the previous one. Check partial
  // groups and the full palette against the original first-match order.
  for (const [colors, algo] of [
    [THEMES.WPLACE_SIMPLE.slice(0, 17), "KNOLL"],
    [THEMES.WPLACE_SIMPLE, "EMA_EXACT"],
    [THEMES.WPLACE_COMPLETE.slice(0, 33), "EMA_CONSTANT"],
    [THEMES.WPLACE_COMPLETE.slice(0, 63), "EMA_SWEEP"],
    [THEMES.WPLACE_COMPLETE, "EMA_EXACT"],
  ]) {
    await compare("N-Candidate " + algo + " " + colors.length, {
      ...request,
      linearize: false,
      chain: [
        step("N-Candidate", {
          algo,
          palette: palette(colors, "RGB"),
          ...(algo === "EMA_SWEEP" ? { candidates: 4, sweepTests: 4 } : {}),
        }),
      ],
    });
  }
  const large = [...THEMES.WPLACE_COMPLETE, ...THEMES.CGA];
  // These nearly equidistant CGA samples expose different float rounding
  // on different renderers. Use each browser's own WebGL result as the reference.
  const ties = [
    [48, 99, 170],
    [218, 170, 44],
    [126, 170, 42],
    [170, 228, 0],
  ];
  await compare("Quantize RGB Approx ties", {
    ...request,
    linearize: false,
    width: ties.length,
    height: 1,
    imageData: Uint8Array.from(ties.flatMap((rgb) => [...rgb, 255])).buffer,
    chain: [step("Quantize", { palette: palette(THEMES.CGA, "RGB_APPROX") })],
  });
  for (const linearize of [false, true]) {
    const req = { ...request, linearize };
    // A palette samples the completed effect before strength or the next stage.
    const ink = palette(THEMES.ANIME_NINETIES_CEL, "OKLAB");
    for (const name of [
      "Anime Tone Bands",
      "Sepia",
      "Emboss",
      "Gradient Map",
      "Mirror",
      "Flip",
      "Dot Matrix",
      "Kuwahara",
    ]) {
      await compare(name + " custom inks", {
        ...req,
        chain: [step(name, { palette: ink, ...(name === "Mirror" ? { mode: "BOTH" } : {}) })],
      });
    }
    const mirror = { ...req, chain: [step("Mirror", { mode: "KALEIDOSCOPE", palette: ink })] };
    const { fallbackAdapter } = await import("/packages/ditherer-filters/src/gpu/device.ts");
    if (fallbackAdapter) {
      if (await computeChain(mirror)) throw Error("Software kaleidoscope changed ink");
    } else await compare("Kaleidoscope custom inks", mirror);
    await compare(
      "Masked output palette inside a chain",
      {
        ...req,
        chain: [
          step("Invert", {}, "left"),
          { ...step("Sepia", { palette: levels(4) }, "middle"), mix: { strength: 0.6 } },
          step("Flip", {}, "end"),
        ],
      },
      1,
    );
    for (const name of ["Ordered", "Quantize"]) {
      const settings = name === "Ordered" ? ordered : {};
      for (const algorithm of ["RGB", "RGB_APPROX", "HSV", "LAB", "OKLAB"]) {
        const colors = algorithm.startsWith("RGB") ? THEMES.CGA : THEMES.WPLACE_SIMPLE;
        await compare(name + " " + algorithm, {
          ...req,
          chain: [step(name, { ...settings, palette: palette(colors, algorithm) })],
        });
      }
      await compare(name + " large", {
        ...req,
        chain: [step(name, { ...settings, palette: palette(large, "RGB") })],
      });
      await compare(name + " one level", {
        ...req,
        chain: [step(name, { ...settings, palette: levels(1) })],
      });
    }
    await compare("Ordered Classic", {
      ...req,
      chain: [
        step("Ordered", {
          ...ordered,
          thresholdMap: "BAYER_3X3",
          thresholdPolarity: "CLASSIC",
          palette: levels(7),
        }),
      ],
    });
    await compare(
      "Halftone dots",
      {
        ...req,
        chain: [
          step("Halftone", {
            size: 65,
            levels: 8,
            sizeMultiplier: 1.5,
            offset: 0.3,
            background: "#1543ff",
          }),
        ],
      },
      1,
    );
    await compare("Halftone palette", {
      ...req,
      chain: [
        step("Halftone", { size: 2, levels: 2, palette: palette(THEMES.WPLACE_SIMPLE, "OKLAB") }),
      ],
    });
  }
  const seeded = (w, h) => ({
    ...request,
    width: w,
    height: h,
    linearize: false,
    imageData: Uint8Array.from({ length: w * h * 4 }, (_, i) =>
      i % 4 === 3 ? 255 : (Math.imul(i + 3, 2654435761) >>> 12) & 255,
    ).buffer,
  });
  // Alternate single-scale, multiscale and depth textures at the same
  // size. A stale attachment can change the colors fed to a later palette.
  for (const name of ["Gaussian Blur", "Bloom", "Relight", "Gaussian Blur"])
    await compare(name + " texture reuse", { ...seeded(96, 72), chain: [step(name, {})] }, 1);
  // Integer row boundaries in a bottom-up texture pick the row just above.
  const dots = step("Halftone", { size: 64, levels: 256, sizeMultiplier: 1.5 });
  await compare("Halftone sampling", { ...seeded(128, 128), chain: [dots] }, 1);
  await compare("Halftone partial cells", { ...seeded(129, 128), chain: [dots] }, 1);
  await compare(
    "Halftone half-byte means",
    { ...request, linearize: false, chain: [step("Halftone", { size: 2, levels: 256 })] },
    1,
  );
  for (const linearize of [false, true]) {
    // At this width a float reciprocal can map the left edge of a
    // two-pixel block to the preceding cell. A 2x2 checker must survive.
    const req = { ...seeded(194, 178), linearize };
    const checker = Uint8Array.from(new Uint8Array(req.imageData), (_, i) => {
      const x = (i >> 2) % req.width,
        y = Math.floor((i >> 2) / req.width);
      return i % 4 === 3 ? 255 : ((x >> 1) ^ (y >> 1)) & 1 ? 255 : 0;
    });
    const blocks = { ...req, imageData: checker.buffer, chain: [step("Pixelate", { scale: 0.5 })] };
    for (const draw of [run, computeChain]) {
      const frame = await draw(blocks);
      if (!frame || new Uint8Array(frame.imageData).some((v, i) => v !== checker[i]))
        throw Error("Pixelate changed a solid two-pixel block");
    }
    await compare("Pixelate cell boundaries", {
      ...req,
      chain: [step("Pixelate", { scale: 0.5 })],
    });
    await compare("Pixelate levels", {
      ...req,
      chain: [step("Pixelate", { scale: 0.25, palette: levels(7) })],
    });
    await compare("Pixelate RGB", {
      ...req,
      chain: [
        step("Pixelate", {
          scaleXOverride: 0.42,
          scaleYOverride: 0.31,
          palette: palette(THEMES.CGA, "RGB"),
        }),
      ],
    });
    await compare("Pixelate large scale", {
      ...req,
      chain: [
        step("Pixelate", {
          scale: 0.85,
          palette: palette(THEMES.WPLACE_SIMPLE, "OKLAB"),
        }),
      ],
    });
  }
  // Half-byte cell means must stay stable through a later palette pass.
  await compare("Pixelate then Ordered", {
    ...seeded(195, 129),
    chain: [
      step("Pixelate", { scale: 0.33 }),
      step(
        "Ordered",
        { thresholdMap: "BAYER_4X4", palette: palette(THEMES.KIROKAZE_GAMEBOY, "OKLAB") },
        "1",
      ),
    ],
  });
  // No silent color truncation or fallback to a different distance measure.
  const invalid = [
    palette(THEMES.WPLACE_SIMPLE, "unknown"),
    palette(
      [
        [0, 0],
        [255, 255, 255],
      ],
      "RGB",
    ),
    palette(
      Array.from({ length: 257 }, (_, k) => [k & 255, k >> 8, 0]),
      "RGB",
    ),
  ];
  for (const name of ["Ordered", "Quantize", "Halftone", "Pixelate"]) {
    for (const unsupported of invalid) {
      if (
        planChain({ ...request, linearize: false, chain: [step(name, { palette: unsupported })] })
      )
        throw Error(name + " should defer unsupported palettes");
    }
  }
  console.log("bench: " + count + " palette parity cases passed");
}

// Sampled palettes exercise shared first-stage analysis, late palette
// readback, and the GPU assignment and reduction of large Lab samples.
export async function sampledPaletteChecks(hd = false) {
  const { runWorkerFilterRequest: run } =
    await import("/packages/ditherer-filters/src/workers/filterWorker.ts");
  const { computeChain } = await import("/packages/ditherer-filters/src/gpu/chain.ts");
  const { compatibleOutput } = await import("/packages/ditherer-filters/src/gpu/precision.ts");
  const { filterIndex } = await import("/packages/ditherer-filters/src/filters/index.ts");
  const { serializeOptions } = await import("/src/utils/serializeOptions.ts");
  const [width, height] = hd ? [1280, 720] : [385, 241];
  const images = [];
  for (const name of [
    "pepper",
    "BoatsColor",
    "airplane",
    "baboon",
    "barbara",
    "fruits",
    "goldhill",
    "monarch",
    "sailboat",
    "soccer",
  ]) {
    const picture = new Image();
    picture.src = "/test-assets/image/" + name + ".png";
    await picture.decode();
    const cx = new OffscreenCanvas(width, height).getContext("2d");
    cx.drawImage(picture, 0, 0, width, height);
    images.push(cx.getImageData(0, 0, width, height).data.buffer);
  }
  const make = (name, options = {}) => ({
    id: name,
    displayName: name,
    filterName: name,
    options: serializeOptions({ ...filterIndex[name].defaults, ...options }),
  });
  const median = (times) => times.sort((a, b) => a - b)[times.length >> 1].toFixed(1);
  const request = {
    width,
    height,
    webglAcceleration: true,
    wasmAcceleration: true,
    degaussFrame: -2147483648,
    stepOutputs: false,
    isAnimating: true,
    hasVideoInput: true,
    linearize: false,
    prevInputs: {},
    prevOutputs: {},
    emaMaps: {},
  };
  const failed = [];
  for (const chain of [
    [make("K-means")],
    [make("K-means", { k: 16, seed: 9191, sampleRate: hd ? 4 : 2 })],
    [
      make("Levels", { blackPoint: 12, whitePoint: 235 }),
      make("Pixelate", { scale: 0.25 }),
      make("K-means", { k: 16 }),
    ],
    [make("Octree Quantize")],
    [make("Median Cut")],
    [make("Median Cut", { colorMode: "LAB" })],
    [make("Invert"), make("Median Cut", { levels: 13, sampleRate: 1, adaptMode: "AVERAGE" })],
  ]) {
    let gpu = 0,
      close = 0;
    const baseline = [],
      actual = [];
    const tag = chain
      .map((s) =>
        s.filterName === "Median Cut"
          ? s.displayName + " " + s.options.colorMode + " " + s.options.adaptMode
          : s.displayName,
      )
      .join(" + ");
    for (let frameIndex = 0; frameIndex < 16; frameIndex++) {
      const frame = {
        ...request,
        chain,
        frameIndex,
        imageData: images[frameIndex % images.length],
      };
      const start = performance.now();
      const ref = await run(frame);
      const cut = performance.now();
      const output = await run({ ...frame, webgpu: true });
      const end = performance.now();
      if (frameIndex >= 10) {
        baseline.push(cut - start);
        actual.push(end - cut);
        if (output.stepTimes[0].backend === "WebGPU") gpu++;
      }
      const matches = (result) =>
        result && compatibleOutput(chain, width, height, result.imageData, ref.imageData);
      if (!matches(output)) failed.push([tag, frameIndex, output.stepTimes[0].backend]);
      if (frameIndex < images.length) {
        const direct = await computeChain(frame, true);
        if (matches(direct)) close++;
        else if (direct && chain.at(-1).filterName === "Median Cut")
          failed.push([tag, frameIndex, "GPU palette"]);
      }
    }
    console.log(
      "bench: sampled",
      tag,
      width,
      "trials",
      close + "/10",
      "selected",
      gpu + "/6",
      "ms",
      median(baseline),
      median(actual),
    );
  }
  if (failed.length) throw Error("Changed palette " + JSON.stringify(failed));
}
