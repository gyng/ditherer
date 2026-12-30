// Force the accelerated implementation even when Auto prefers WASM. Keep
// the fixtures independent of renderer timing and verify production wire data.
export async function parallelChecks(hd = false) {
  const { computeChain } = await import("/packages/ditherer-filters/src/gpu/chain.ts");
  const { diffusionKernels } = await import("/packages/ditherer-filters/src/gpu/diffusion.ts");
  const { compatibleOutput } = await import("/packages/ditherer-filters/src/gpu/precision.ts");
  const { runWorkerFilterRequest: run } =
    await import("/packages/ditherer-filters/src/workers/filterWorker.ts");
  const { filterIndex } = await import("/packages/ditherer-filters/src/filters/index.ts");
  const { user } = await import("/packages/ditherer-filters/src/palettes/index.ts");
  const { THEMES } = await import("/packages/ditherer-filters/src/palettes/user.ts");
  const { serializeOptions } = await import("/src/utils/serializeOptions.ts");
  const { wasmReady } = await import("/packages/ditherer-filters/src/utils/index.ts");
  if (!(await wasmReady)) throw Error("Missing WASM reference");
  const width = hd ? 1280 : 257,
    height = hd ? 720 : 167;
  const input = new Image();
  input.src = "/test-assets/image/pepper.png";
  await input.decode();
  const ctx = new OffscreenCanvas(width, height).getContext("2d");
  ctx.drawImage(input, 0, 0, width, height);
  const photo = ctx.getImageData(0, 0, width, height).data.buffer;
  const tones = Uint8Array.from({ length: width * height * 4 }, (_, i) => {
    if (i % 4 === 3) return 255;
    const x = (i >> 2) % width,
      y = Math.floor(i / 4 / width);
    return y < height / 2 ? Math.round((x * 255) / (width - 1)) : x < width / 2 ? 92 : 175;
  }).buffer;
  const cases = [...diffusionKernels.keys(), "Riemersma"].map((name) => [name, {}]);
  for (const rowAlternation of ["TRIANGULAR", "BITREVERSE", "GRAYCODE", "PRIME", "RANDOM"]) {
    cases.push(["Floyd-Steinberg", { scanOrder: "VERTICAL", rowAlternation }]);
  }
  for (const [name, properties] of [
    ["Floyd-Steinberg", { scanOrder: "VERTICAL", rowAlternation: "BLOCK3" }],
    [
      "Sierra",
      {
        rowAlternation: "REVERSE",
        palette: { ...filterIndex.Sierra.defaults.palette, options: { levels: 5 } },
      },
    ],
    ["Riemersma", { memoryLength: 96, falloffRatio: 0.48 }],
    ["Riemersma", { memoryLength: 4, errorStrength: 0.5 }],
    [
      "Riemersma",
      {
        palette: {
          ...user,
          options: {
            ...user.options,
            colors: [
              [0, 0, 0, 255],
              [255, 255, 255, 255],
            ],
            colorDistanceAlgorithm: "RGB_APPROX",
          },
        },
      },
    ],
    [
      "Atkinson",
      {
        palette: {
          ...user,
          options: { ...user.options, colors: THEMES.MONDRIAN, colorDistanceAlgorithm: "OKLAB" },
        },
      },
    ],
    [
      "Atkinson",
      {
        palette: {
          ...user,
          options: { ...user.options, colors: THEMES.MAC2, colorDistanceAlgorithm: "OKLAB" },
        },
      },
    ],
  ])
    cases.push([name, properties]);
  // A constant shade exposes the same first dot recurring at every
  // section of a Hilbert walk or every tile of a row scan.
  function stripeRange(buffer, period) {
    const data = new Uint8Array(buffer);
    const rows = Array(period).fill(0);
    const cols = Array(period).fill(0);
    const w = width - (width % period),
      h = height - (height % period);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const v = data[4 * (y * width + x)];
        rows[y % period] += v;
        cols[x % period] += v;
      }
    const span = (a) => Math.max(...a) - Math.min(...a);
    return (period * Math.max(span(rows), span(cols))) / (w * h);
  }
  let checked = 0;
  const errors = [];
  for (const [filterName, settings] of cases)
    for (const linearize of [false, true]) {
      const options = serializeOptions({ ...filterIndex[filterName].defaults, ...settings });
      const chain = [{ filterName, displayName: filterName, id: "a", options, previewSize: 80 }];
      const fills =
        filterName === "Riemersma" && options.memoryLength >= 32
          ? linearize
            ? [247, 251]
            : [11, 48, 245]
          : [];
      // Half tones and thirds can lock into a different texture even
      // when the total ink matches. Other shades show every tile seam.
      if (filterName === "Sierra lite" && !linearize) fills.push(127, 128);
      if (filterName === "Jarvis" && linearize) fills.push(213);
      if (filterName === "Sierra 2-row" && !linearize) fills.push(45);
      if (filterName === "Burkes" && !linearize) fills.push(192);
      for (const sample of [tones, photo, ...fills]) {
        const imageData =
          typeof sample === "number"
            ? Uint8Array.from({ length: width * height * 4 }, (_, i) =>
                i % 4 === 3 ? 255 : sample,
              ).buffer
            : sample;
        const req = {
          width,
          height,
          chain,
          imageData,
          frameIndex: 5,
          isAnimating: true,
          hasVideoInput: true,
          stepOutputs: false,
          webglAcceleration: true,
          wasmAcceleration: true,
          linearize,
          prevInputs: {},
          prevOutputs: {},
          emaMaps: {},
          degaussFrame: -2147483648,
        };
        const ref = await run(req);
        const gpu = await computeChain(req);
        const repeated = await computeChain({
          ...req,
          chain: [{ ...chain[0], previewSize: undefined }],
          frameIndex: 17,
        });
        const tag =
          filterName +
          " " +
          (settings.rowAlternation ?? Object.keys(settings).join(",")) +
          " " +
          linearize +
          " " +
          (sample === tones ? "tones" : sample === photo ? "photo" : "gray " + sample);
        if (!gpu || !repeated || !gpu.previews?.a)
          throw Error(tag + " declined or missing preview");
        // On detailed samples also exercise the actual input-based trial.
        // Deliberately withhold the old output as a source of expected dots.
        if (
          typeof sample !== "number" &&
          !compatibleOutput(chain, width, height, gpu.imageData, req.imageData, true, req)
        )
          errors.push(tag + " failed independent diffusion check");
        if (!compatibleOutput(chain, width, height, gpu.imageData, ref.imageData))
          errors.push(tag + " tone or ink");
        // A cut to a flat third can change the texture after a successful
        // trial on a photograph. Accept a guarded fallback or a close match.
        if (hd && filterName === "Jarvis" && sample === photo) {
          for (const tone of linearize ? [157] : [85, 86]) {
            const flat = {
              ...req,
              imageData: new Uint32Array(width * height).fill(0xff000000 + tone * 0x10101).buffer,
            };
            const expected = await run(flat);
            const candidate = await computeChain(flat);
            if (
              candidate &&
              !compatibleOutput(chain, width, height, candidate.imageData, expected.imageData)
            )
              errors.push(tag + " third " + tone);
            checked++;
          }
        }
        if (sample === 48 || sample === 45 || sample === 192) {
          const period = filterName === "Riemersma" ? 16 : 32;
          if (stripeRange(gpu.imageData, period) > stripeRange(ref.imageData, period) + 16)
            errors.push(tag + " periodic stripes");
        }
        const x = new Uint32Array(gpu.imageData),
          y = new Uint32Array(repeated.imageData);
        if (x.some((v, i) => v !== y[i] || v >>> 24 !== 255))
          errors.push(tag + " shimmer or alpha");
        checked++;
      }
    }
  // On a textured picture, small residuals at the end of each tile can
  // accumulate over hundreds of rows without a visible shift in tone.
  const w = width,
    h = hd ? height : 512;
  input.src = "/test-assets/image/barbara.png";
  await input.decode();
  const picture = new OffscreenCanvas(w, h).getContext("2d");
  picture.drawImage(input, 0, 0, w, h);
  const texture = picture.getImageData(0, 0, w, h).data.buffer;
  const imageData = Uint8Array.from({ length: w * h * 4 }, (_, i) =>
    i % 4 === 3 ? 255 : Math.round((((i >> 2) % w) * 255) / (w - 1)),
  ).buffer;
  for (const colors of [THEMES.WPLACE_SIMPLE, THEMES.WPLACE_COMPLETE]) {
    const filterName = "Floyd-Steinberg";
    const palette = {
      ...user,
      options: { ...user.options, colors, colorDistanceAlgorithm: "RGB_APPROX" },
    };
    const chain = [
      {
        filterName,
        displayName: filterName,
        id: "a",
        options: serializeOptions({ ...filterIndex[filterName].defaults, palette }),
      },
    ];
    const req = {
      width: w,
      height: h,
      chain,
      imageData,
      frameIndex: 5,
      isAnimating: true,
      hasVideoInput: true,
      stepOutputs: false,
      webglAcceleration: true,
      wasmAcceleration: true,
      linearize: false,
      prevInputs: {},
      prevOutputs: {},
      emaMaps: {},
      degaussFrame: -2147483648,
    };
    for (const frame of [
      req,
      { ...req, linearize: true },
      { ...req, linearize: true, imageData: texture },
    ]) {
      const gpu = await computeChain(frame);
      const ref = await run(frame);
      if (
        !gpu ||
        !compatibleOutput(chain, w, h, gpu.imageData, frame.imageData, true, frame) ||
        !compatibleOutput(chain, w, h, gpu.imageData, ref.imageData)
      )
        throw Error(
          "Custom diffusion rejected or changed the " +
            (frame.imageData === texture ? "photo" : "ramp"),
        );
      checked++;
    }
    // A red just two levels from a palette ink can drift enough to
    // change the colors after a cut when RGB weights are extrapolated.
    for (const rgb of [
      [239, 26, 34, 255],
      [240, 24, 30, 255],
      [0, 0, 255, 255],
    ]) {
      const solid = Uint8Array.from(new Uint8Array(imageData), (_, i) => rgb[i % 4]).buffer;
      if (await computeChain({ ...req, imageData: solid, frameIndex: 6 }))
        throw Error("Custom diffusion accepted a sustained out-of-gamut color");
    }
  }
  console.log(
    "bench: parallel scans",
    checked,
    "frames",
    width,
    height,
    "failures",
    JSON.stringify(errors),
  );
  if (errors.length) throw Error("Parallel diffusion failed " + JSON.stringify(errors));
}
