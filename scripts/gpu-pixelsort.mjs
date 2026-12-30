// A stable sort must preserve equal keys and every gate. Check every byte
// against the original JS implementation, including after warm-up.
// Reuse the same moving picture and worker to check raw BMP damage.
export async function pixelsortChecks(hd = false) {
  const { computeChain } = await import("/packages/ditherer-filters/src/gpu/chain.ts");
  const { runWorkerFilterRequest: render } =
    await import("/packages/ditherer-filters/src/workers/filterWorker.ts");
  const { createFilterWorker } =
    await import("/packages/ditherer-filters/src/workers/workerRPC.ts");
  const { default: glitch } = await import("/packages/ditherer-filters/src/filters/glitchblob.ts");
  const request = (width, height, options, imageData, frameIndex = 0, name = "Pixelsort") => ({
    width,
    height,
    imageData,
    frameIndex,
    chain: [{ id: "0", filterName: name, displayName: name, options }],
    mediaTime: frameIndex / 30,
    playbackTime: frameIndex / 30,
    hasVideoInput: true,
    isAnimating: true,
    stepOutputs: false,
    shareFinalOutput: true,
    wasmAcceleration: true,
    webglAcceleration: true,
    linearize: true,
    convertGrayscale: false,
    prevInputs: {},
    prevOutputs: {},
    emaMaps: {},
    degaussFrame: -2147483648,
  });
  function compare(a, b, description) {
    const source = new Uint32Array(a),
      result = new Uint32Array(b);
    if (source.length !== result.length) throw Error(description + " missing result");
    for (let i = 0; i < source.length; i++)
      if (source[i] !== result[i]) throw Error(description + " changed pixel " + i);
  }
  let seed = 377;
  for (const [width, height, direction, comparator] of [
    [321, 117, "ROW", "LUMINANCE"],
    [17, 2048, "COLUMN", "LUMINANCE"],
    [1, 9, "ROW", "RGBA"],
    [2047, 8, "ROW", "RGBA"],
    [29, 90, "COLUMN", "GBRA"],
    [1025, 9, "ROW", "BGRA"],
  ]) {
    const bytes = Uint8Array.from({ length: width * height * 4 }, (_, i) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return i % 4 === 3 ? 255 : seed >>> 24;
    });
    // Several RGB triples which round to just below, exactly, or just above 50.
    [
      [9, 67, 70],
      [10, 36, 227],
      [17, 47, 152],
      [2, 56, 145],
      [20, 68, 36],
      [13, 57, 111],
      [0, 0, 0],
      [255, 255, 255],
    ].forEach((rgb, i) => bytes.set(rgb, 4 * i * (direction === "COLUMN" ? width : 1)));
    for (const setup of [
      { sortPixelLuminanceAbove: 0, sortPixelLuminanceBelow: 255 },
      { sortPixelLuminanceBelow: 200.5, maxIntervalSize: 11, sortDirection: "DESCENDING" },
      { sortPixelLuminanceAbove: 50, sortPixelLuminanceBelow: 50 },
    ]) {
      const req = request(width, height, { direction, comparator, ...setup }, bytes.buffer);
      const ref = await render(req);
      const out = await computeChain(req, true);
      compare(
        ref.imageData,
        out?.imageData,
        [direction, comparator, JSON.stringify(setup)].join(" "),
      );
    }
  }
  const torn = {
    ...glitch.defaults,
    format: "IMAGE_BMP",
    errors: 14,
    hitSize: 45,
    errTranspose: false,
    errSubstitute: false,
    errShift: true,
    errSwap: true,
    hold: true,
    seed: 7,
  };
  const all = {
    ...torn,
    errTranspose: true,
    errSubstitute: true,
    errRepeat: true,
    errDrop: true,
    errors: 64,
    hitSize: 100,
  };
  // Different BMP row padding, overlapping edits and all six kinds of run.
  for (const width of [116, 117, 118, 119]) {
    const height = 127;
    const bytes = Uint8Array.from({ length: width * height * 4 }, (_, i) =>
      i % 4 === 3 ? 255 : (i * 7 + (i % 11)) & 255,
    );
    for (const [index, options] of [
      torn,
      { ...all, area: "MIDDLE" },
      { ...all, area: "BURST", hold: false },
      { ...all, area: "TOP", hold: false, newDamage: "rate" },
      { ...all, area: "BOTTOM", hold: false, newDamage: "redraw" },
    ].entries()) {
      const req = request(width, height, options, bytes.buffer, index + 1, "Glitch");
      const ref = await render(req);
      const out = await computeChain(req, true);
      compare(ref.imageData, out?.imageData, "BMP " + width + " " + options.area);
    }
  }
  // A one-byte interpolation tie can change a full JPEG block after a
  // sort. Check the entire chain at the resolution used by the look.
  const { fallbackAdapter } = await import("/packages/ditherer-filters/src/gpu/device.ts");
  if (!fallbackAdapter) {
    const { filterIndex } = await import("/packages/ditherer-filters/src/filters/index.ts");
    const { compatibleOutput } = await import("/packages/ditherer-filters/src/gpu/precision.ts");
    const chain = ["Pixelsort", "Chromatic aberration", "Scan Line Shift", "JPEG Artifact"].map(
      (name, i) => ({
        id: String(i),
        filterName: name,
        displayName: name,
        options: filterIndex[name].defaults,
      }),
    );
    const w = hd ? 1280 : 195;
    const h = hd ? 720 : 129;
    let state = 2693;
    const input = Uint8Array.from({ length: w * h * 4 }, (_, i) => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return i % 4 === 3 ? 255 : hd ? state >>> 24 : (Math.imul(i + 3, 2654435761) >>> 12) & 255;
    });
    const frame = { ...request(w, h, {}, input.buffer, 3), chain };
    const ref = await render(frame);
    const out = await computeChain(frame, true);
    if (!out || !compatibleOutput(chain, w, h, out.imageData, ref.imageData))
      throw Error("Channel sampling changed the compressed image after Pixelsort");
  }
  const image = new Image();
  image.src = "/og-image.jpg";
  await image.decode();
  const width = hd ? 1280 : 641,
    height = hd ? 720 : 359;
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const frames = [0, 1].map((n) => {
    ctx.drawImage(image, -31 * n, 0, width + 31, height);
    return ctx.getImageData(0, 0, width, height).data.buffer;
  });
  const median = (values) =>
    values
      .slice()
      .sort((a, b) => a - b)
      [values.length >> 1].toFixed(1);
  const client = createFilterWorker();
  try {
    for (const [name, options] of [
      ["Pixelsort", { direction: "COLUMN" }],
      ["Pixelsort", { direction: "ROW" }],
      ["Glitch", torn],
    ]) {
      const label = options.direction ?? "Torn Bitmap";
      const baseline = [],
        automatic = [],
        expected = [];
      let backend;
      for (let i = 0; i < 46; i++) {
        await new Promise((resolve) => requestAnimationFrame(resolve));
        const start = performance.now();
        const bytes = frames[i & 1].slice(0);
        const req = request(width, height, options, bytes, i, name);
        const result = await client.run({ ...req, webgpu: i >= 7 }, [bytes]);
        const elapsed = performance.now() - start;
        if (i < 7) {
          if (i >= 2) baseline.push(elapsed);
          expected[i & 1] = result.imageData;
        } else {
          automatic.push(elapsed);
          compare(expected[i & 1], result.imageData, label + " frame " + i);
        }
        backend = result.stepTimes[0].backend;
      }
      console.log(
        "bench: " + name,
        width,
        label,
        "reference",
        median(baseline),
        "automatic last 8",
        median(automatic.slice(-8)),
        "ms",
        backend,
      );
    }
  } finally {
    client.dispose();
  }
}
