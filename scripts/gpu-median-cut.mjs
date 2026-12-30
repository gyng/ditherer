// Sorting the distinct samples makes a small independent oracle for the
// weighted splits. The real implementations use histograms instead.
export async function medianCutChecks() {
  const { computeChain, planChain } = await import("/packages/ditherer-filters/src/gpu/chain.ts");
  const gpu = await import("/packages/ditherer-filters/src/gpu/device.ts");
  const { runWorkerFilterRequest: run } =
    await import("/packages/ditherer-filters/src/workers/filterWorker.ts");
  const { rgba2laba, laba2rgba } = await import("/packages/ditherer-filters/src/utils/index.ts");
  const channels = [0, 1, 2];
  function palette(bytes, width, height, { sampleRate, levels, adaptMode, colorMode }) {
    const lab = colorMode === "LAB";
    const colors = new Map();
    for (let y = 0; y < height; y += sampleRate)
      for (let x = 0; x < width; x += sampleRate) {
        const i = (y * width + x) * 4;
        const key = bytes[i] * 65536 + bytes[i + 1] * 256 + bytes[i + 2];
        if (!colors.has(key)) {
          const rgb = [...bytes.slice(i, i + 3)];
          colors.set(key, { rgb, axes: lab ? rgba2laba([...rgb, 255]) : rgb, first: i, weight: 0 });
        }
        colors.get(key).weight++;
      }
    const along = (axis) => (a, b) => a.axes[axis] - b.axes[axis] || a.first - b.first;
    function bucket(items) {
      const ranges = channels.map((j) => {
        const values = items.map((p) => p.axes[j]);
        return Math.max(...values) - Math.min(...values);
      });
      const weight = items.reduce((sum, p) => sum + p.weight, 0);
      const widest = Math.max(...ranges);
      const first = items[0];
      items.sort(along(ranges.indexOf(widest)));
      let sum = 0;
      const mid = items.findIndex((p) => (sum += p.weight) * 2 >= weight);
      let rgb = adaptMode === "MID" ? items[mid].rgb : first.rgb;
      if (adaptMode === "AVERAGE") {
        const avg = channels.map(
          (j) => items.reduce((n, p) => n + p.weight * p.axes[j], 0) / weight,
        );
        rgb = lab ? laba2rgba([...avg, 255]) : avg.map(Math.round);
      }
      return { items, mid, rgb, score: weight * widest };
    }
    const groups = [bucket([...colors.values()])];
    while (groups.length < levels) {
      const score = Math.max(...groups.map((g) => g.score));
      if (!score) break;
      const i = groups.findIndex((g) => g.score === score);
      const { items, mid } = groups[i];
      const cut = Math.min(mid + 1, items.length - 1);
      groups.splice(i, 1, bucket(items.slice(0, cut)), bucket(items.slice(cut)));
    }
    return groups.map((g) => g.rgb);
  }
  const colors = [
    [90, 50, 40],
    [90, 180, 40],
    [90, 80, 210],
    [90, 50, 40],
    [0, 0, 0],
    [210, 80, 60],
    [210, 0, 40],
    [90, 180, 30],
  ];
  // Black and white force a split on L. These center pairs differ in L
  // by 7.33e-8 (distinct keys) and 1.78e-8 (unresolved), respectively.
  const adjacent = [
    [0, 0, 0],
    [106, 62, 87],
    [97, 70, 55],
    [255, 255, 255],
  ];
  const tied = [
    [0, 0, 0],
    [122, 88, 112],
    [4, 106, 142],
    [255, 255, 255],
  ];
  let n = 0;
  for (const [name, levels, adaptMode, sampleRate, pixel, colorMode = "RGB"] of [
    ["axis and population ties", 5, "MID", 1, (i) => colors[i % colors.length]],
    [
      "first appearance",
      6,
      "FIRST",
      2,
      (i) => colors[(i * 17 + Math.floor(i / 7)) % colors.length],
    ],
    ["dominant high end", 3, "AVERAGE", 1, (i) => (i % 11 ? [250, 250, 250] : [i % 23, i % 7, 0])],
    ["odd grid", 7, "MID", 3, (i) => [i % 127, (i * 13) % 17, i % 5]],
    ["averages", 11, "AVERAGE", 2, (i) => [i % 29, (i * 7) % 43, (i * 5) % 19]],
    ["fewer colors than splits", 8, "FIRST", 1, (i) => colors[i % 4]],
    ["one color", 4, "MID", 2, () => [85, 199, 250]],
    ["Lab medians", 9, "MID", 1, (i) => [i % 251, (i * 19) % 253, (i * 37) % 256], "LAB"],
    ["Lab low end", 4, "FIRST", 2, (i) => colors[i % colors.length], "LAB"],
    ["Lab means", 5, "AVERAGE", 1, (i) => [i % 29, (i * 7) % 43, (i * 5) % 19], "LAB"],
    ["Lab shadows", 7, "MID", 1, (i) => [i % 17, (i * 19) % 22, (i * 37) % 27], "LAB"],
    // The lighter bucket's weighted span is larger by about 0.002.
    // Rounding both products to f32 would incorrectly split the dark one.
    [
      "Lab weighted ranges",
      3,
      "MID",
      1,
      (i) => Array(3).fill(i < 4980 ? 0 : i < 9960 ? 16 : i < 13460 ? 120 : 137),
      "LAB",
    ],
    ["adjacent Lab values", 2, "MID", 1, (i) => adjacent[i % 4], "LAB"],
    ["ambiguous Lab values", 2, "MID", 1, (i) => tied[i % 4], "LAB"],
  ]) {
    const width = 161 * sampleRate - 1,
      height = 107 * sampleRate - 1;
    const options = { levels, adaptMode, sampleRate, colorMode };
    const bytes = new Uint8Array(width * height * 4);
    for (let i = 0; i < bytes.length / 4; i++) bytes.set([...pixel(i), 255], 4 * i);
    const expected = palette(bytes, width, height, options);
    const before = name === "odd grid";
    const step = (filterName, options = {}) => ({
      filterName,
      displayName: filterName,
      id: filterName,
      options,
    });
    const chain = [step("Median Cut", options)];
    if (before) chain.unshift(step("Invert", { invertR: true, invertG: true, invertB: true }));
    const req = {
      width,
      height,
      chain,
      imageData: before ? bytes.map((v, i) => (i % 4 === 3 ? v : 255 - v)).buffer : bytes.buffer,
      frameIndex: 0,
      linearize: false,
      hasVideoInput: true,
      isAnimating: true,
      stepOutputs: false,
      webglAcceleration: true,
      wasmAcceleration: true,
      webgpu: true,
      degaussFrame: -2147483648,
      prevInputs: {},
      prevOutputs: {},
      emaMaps: {},
    };
    const plan = planChain(req);
    if (!plan || plan.sampleStage || plan.stages.some((s) => s.passes.some((p) => p.inputArgs)))
      throw Error("Median Cut needs CPU pixels for " + name);
    const attempt = {};
    let rendered = await computeChain(req, true, undefined, attempt);
    if (name === "ambiguous Lab values") {
      if (rendered || attempt.reason !== "quality")
        throw Error("Median Cut did not guard a Lab split it cannot resolve");
      // Once the worker has tried the frame, it must show the full reference
      // palette and explain the decision, even on subsequent draws.
      for (let frameIndex = 0; frameIndex < 5; frameIndex++)
        rendered = await run({ ...req, frameIndex });
      if (rendered.stepTimes[0].webgpuReason !== "quality")
        throw Error("Median Cut lost the reason for a guarded palette");
    }
    if (!rendered) throw Error("Median Cut failed to draw " + name);
    const out = new Uint8Array(rendered.imageData);
    // The editor never sends bitmaps to a software adapter. Chromium 161 on
    // Linux crashes there when anything draws to an offscreen WebGPU canvas.
    if (before && !gpu.fallbackAdapter) {
      const inputBitmap = await createImageBitmap(
        new ImageData(new Uint8ClampedArray(req.imageData), width, height),
      );
      let sent;
      try {
        chain[0].previewSize = 64;
        sent = await computeChain({ ...req, inputBitmap, imageData: new ArrayBuffer(0) });
        if (!sent?.bitmap || sent.imageData.byteLength || sent.previews?.Invert?.width !== 64)
          throw Error("Median Cut lost the bitmap or the earlier preview");
        const ctx = new OffscreenCanvas(width, height).getContext("2d");
        ctx.drawImage(sent.bitmap, 0, 0);
        if (ctx.getImageData(0, 0, width, height).data.some((v, i) => v !== out[i]))
          throw Error("Median Cut changed the sampled palette on a bitmap");
      } finally {
        sent?.bitmap?.close();
        inputBitmap.close();
      }
    }
    for (let i = 0; i < bytes.length; i += 4) {
      let chosen,
        nearest = Infinity;
      for (const ink of expected) {
        const distance =
          (bytes[i] - ink[0]) ** 2 + (bytes[i + 1] - ink[1]) ** 2 + (bytes[i + 2] - ink[2]) ** 2;
        if (distance < nearest) {
          chosen = ink;
          nearest = distance;
        }
      }
      if (out[i + 3] !== 255 || channels.some((j) => out[i + j] !== chosen[j]))
        throw Error(
          "Median Cut " +
            name +
            " pixel " +
            i / 4 +
            " expected " +
            chosen +
            " got " +
            out.slice(i, i + 4),
        );
    }
    n++;
  }
  console.log("bench: Median Cut matched sorted weighted samples in", n, "frames");
}
