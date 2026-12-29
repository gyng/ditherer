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
  async function compare(label, req, tolerance = 0) {
    const ref = await run(req);
    const gpu = await computeChain(req);
    const tag = label + (req.linearize ? " linear" : " sRGB");
    if (!gpu || gpu.imageData.byteLength !== ref.imageData.byteLength)
      throw Error(tag + " unavailable");
    const actual = new Uint8Array(gpu.imageData);
    const expected = new Uint8Array(ref.imageData);
    for (let i = 0; i < actual.length; i++) {
      if (Math.abs(actual[i] - expected[i]) > tolerance)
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
