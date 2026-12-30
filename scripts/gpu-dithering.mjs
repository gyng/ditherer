// Always exercise every dither. The opt-in catalog run covers every picker
// default that the planner accepts, including aliases with different settings.
export async function pickerChecks({ catalog = false, hd = false } = {}) {
  const { planChain } = await import("/packages/ditherer-filters/src/gpu/chain.ts");
  const { compatible, compatibleOutput } =
    await import("/packages/ditherer-filters/src/gpu/precision.ts");
  const { filterList } = await import("/packages/ditherer-filters/src/filters/index.ts");
  const { freshFilter } = await import("/src/components/ChainList/pickerDefaults.ts");
  const { serializeOptions } = await import("/src/utils/serializeOptions.ts");
  const { runWorkerFilterRequest: run } =
    await import("/packages/ditherer-filters/src/workers/filterWorker.ts");
  const { wasmReady } = await import("/packages/ditherer-filters/src/utils/index.ts");
  if (!(await wasmReady)) throw Error("Picker benchmark needs WASM");
  const width = hd ? 1280 : catalog ? 640 : 193,
    height = hd ? 720 : catalog ? 360 : 127;
  const median = (a) => a.slice().sort((x, y) => x - y)[a.length >> 1];
  let ctx, photo;
  if (catalog || hd) {
    photo = new Image();
    photo.src = "/test-assets/image/pepper.png";
    await photo.decode();
    ctx = new OffscreenCanvas(width, height).getContext("2d", { willReadFrequently: true });
  }
  let seed = 891;
  const warmup = 10;
  const measuredFrames = catalog ? 7 : hd ? 9 : 1;
  const pictures = Array.from({ length: warmup + measuredFrames }, (_, i) => {
    if (photo) {
      ctx.drawImage(photo, -i * 2, 0, width + 40, height);
      return ctx.getImageData(0, 0, width, height).data.buffer;
    }
    return Uint8Array.from({ length: width * height * 4 }, (_, i) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return i % 4 === 3 ? 255 : seed >>> 24;
    }).buffer;
  });
  const entries = filterList.filter((e) =>
    catalog ? e.category !== "None" : e.category === "Dithering",
  );
  let checked = 0,
    selected = 0,
    majority = 0,
    compared = 0;
  let referenceMs = 0,
    autoMs = 0;
  const failures = [];
  for (const { filter, displayName } of entries) {
    const entry = {
      id: "a",
      filterName: filter.name,
      displayName,
      options: serializeOptions(freshFilter(filter, true).options ?? filter.defaults),
    };
    const histories = Array.from({ length: 2 }, () => ({
      prevInputs: {},
      prevOutputs: {},
      emaMaps: {},
    }));
    const spec = {
      width,
      height,
      frameIndex: 0,
      ...(catalog && { mediaTime: 0, playbackTime: 0 }),
      imageData: pictures[0],
      webgpu: true,
      chain: [entry],
      stepOutputs: false,
      hasVideoInput: true,
      isAnimating: true,
      degaussFrame: -2147483648,
      linearize: false,
      webglAcceleration: true,
      wasmAcceleration: true,
      convertGrayscale: false,
    };
    if (catalog && !planChain({ ...spec, ...histories[1] })) continue;
    checked++;
    // Keep independent feedback and worker-local history. Glitch and Glitch Blocks
    // uses its slot as a random seed and has no slot-local history. Motion
    // Vectors follows entry IDs, so use a separate ID for each renderer.
    const places = [22, filter.name === "Glitch" || filter.name === "Glitch Blocks" ? 22 : 23];
    const control = [],
      automatic = [],
      checks = [];
    let used = 0;
    for (let i = 0; i < pictures.length; i++) {
      const frames = [];
      // Alternate first draw for catalog timings, preserving the dither
      // fixture's original draw order and clock.
      for (const side of catalog && i % 2 === 0 ? [0, 1] : [1, 0]) {
        const req = {
          ...spec,
          ...histories[side],
          chain: [{ ...entry, id: side ? "auto" : "control", place: places[side] }],
          webgpu: !!side,
          frameIndex: i,
          ...(catalog && { mediaTime: i / 30, playbackTime: i / 30 }),
          imageData: pictures[i],
        };
        const start = performance.now();
        const result = await run(req);
        const elapsed = performance.now() - start;
        if (i >= warmup) {
          (side ? automatic : control).push(elapsed);
          if (side && result.stepTimes[0].backend?.startsWith("WebGPU")) used++;
        }
        frames[side] = result;
        histories[side] = {
          prevInputs: result.prevInputs,
          prevOutputs: Object.fromEntries(
            Object.entries(result.prevOutputs).map(([id, frame]) => [
              id,
              frame.worked ?? frame.imageData,
            ]),
          ),
          emaMaps: result.emaMaps,
        };
      }
      const [reference, candidate] = frames;
      const checking = performance.now();
      // The output of an upscaler can be larger than the input photo.
      if (candidate.width !== reference.width || candidate.height !== reference.height)
        throw Error(
          `${displayName} frame ${i} got ${candidate.width}×${candidate.height}, expected ${reference.width}×${reference.height}`,
        );
      if (
        !compatibleOutput(
          spec.chain,
          reference.width,
          reference.height,
          candidate.imageData,
          reference.imageData,
          false,
          { imageData: pictures[i], linearize: spec.linearize, frameIndex: i },
        ) &&
        // As in gpu-video-effects.mjs: each side builds on its own last frame here, and turning
        // the hue of a pixel that is already one off can carry it to two.
        !(
          displayName === "Video feedback" &&
          compatible(candidate.imageData, reference.imageData, 2)
        )
      ) {
        const failure = `${displayName} changed pixels on frame ${i} (${candidate.stepTimes[0].backend})`;
        if (!catalog) throw Error(failure);
        failures.push(failure);
      }
      checks.push(performance.now() - checking);
      compared++;
      if (displayName === "Riemersma" && !reference.stepTimes[0].backend?.startsWith("WASM"))
        throw Error("Riemersma lost its Hilbert renderer");
    }
    if (used) selected++;
    if (used > automatic.length / 2) majority++;
    const baseline = median(control);
    const chosen = median(automatic);
    referenceMs += baseline;
    autoMs += chosen;
    if (hd || catalog)
      console.log(
        catalog ? "bench: picker" : "bench: dither",
        displayName,
        "reference",
        baseline.toFixed(1),
        "auto",
        chosen.toFixed(1),
        "check",
        median(checks).toFixed(1),
        "WebGPU",
        used + "/" + automatic.length,
      );
  }
  if (catalog) {
    if (!checked) throw Error("No eligible picker defaults");
    console.log(
      "bench: catalog",
      width + "×" + height,
      checked + "/" + entries.length,
      "picker defaults eligible,",
      compared,
      "frames compared,",
      failures.length,
      "mismatches,",
      selected,
      "defaults selected WebGPU after warm-up,",
      majority,
      "on most frames",
    );
    console.log(
      "bench: mean of warm medians per default, reference",
      (referenceMs / checked).toFixed(2),
      "ms, auto",
      (autoMs / checked).toFixed(2),
      "ms",
    );
    if (failures.length) throw Error(failures.join("\n"));
    return;
  }
  console.log(
    "bench: changing frames within limits for",
    entries.length,
    "dithers,",
    majority,
    "defaults selected WebGPU",
  );
}
