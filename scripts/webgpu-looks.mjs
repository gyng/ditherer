// Verify the same serialized chains the editor sends for bundled looks.
// Count the cases excluded by the runtime parity gate separately from ports.
export async function lookChecks(hd = false) {
  const { CHAIN_PRESETS } = await import("/src/components/ChainList/presets.ts");
  const { resolvePresetFilter } = await import("/src/components/ChainList/randomLook.ts");
  const { serializeOptions } = await import("/src/utils/serializeOptions.ts");
  const { compatibleOutput } = await import("/packages/ditherer-filters/src/gpu/precision.ts");
  const { applyVectorGlow } =
    await import("/packages/ditherer-filters/src/filters/vectorDisplay.ts");
  const { captureVector } = await import("/packages/ditherer-filters/src/gpu/vector.ts");
  const { planChain, computeChain } = await import("/packages/ditherer-filters/src/gpu/chain.ts");
  const { runWorkerFilterRequest: render } =
    await import("/packages/ditherer-filters/src/workers/filterWorker.ts");
  // Reuse the actual Automatic draw's beam and reduced glow on a fresh
  // canvas. The look checks start at a cut, with no prior trail.
  async function vectorComparison(req) {
    let raster;
    const result = await render(
      captureVector({ ...req, webgpu: true }, (data) => {
        raster = data;
      }),
    );
    if (!raster) throw Error("Vector raster unavailable");
    const { width, height, chain } = req;
    const copy = (pixels, w, h) => {
      const canvas = new OffscreenCanvas(w, h);
      canvas
        .getContext("2d", { willReadFrequently: true })
        .putImageData(new ImageData(new Uint8ClampedArray(pixels), w, h), 0, 0);
      return canvas;
    };
    const ctx = copy(raster.beam, width, height).getContext("2d");
    applyVectorGlow(
      ctx,
      raster.glow.map((layer) => ({
        canvas: copy(layer.pixels, layer.width, layer.height),
        amount: layer.amount,
      })),
    );
    const imageData = ctx.getImageData(0, 0, width, height).data.buffer;
    const expected = await render({ ...req, imageData, chain: chain.slice(1) });
    return { result, expected };
  }
  function texture(width, height, seed) {
    const pixels = new Uint8Array(width * height * 4);
    for (let i = 0; i < pixels.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      pixels[i] = i % 4 === 3 ? 255 : seed >>> 24;
    }
    return pixels.buffer;
  }
  const width = hd ? 1280 : 195,
    height = hd ? 720 : 129;
  const imageData = hd
    ? texture(width, height, 2693)
    : Uint8Array.from({ length: width * height * 4 }, (_, i) =>
        i % 4 === 3 ? 255 : (Math.imul(i + 3, 2654435761) >>> 12) & 255,
      ).buffer;
  function delta(a, b) {
    if (a.byteLength !== b.byteLength) return Infinity;
    const x = new Uint8Array(a),
      y = new Uint8Array(b);
    let max = 0;
    for (let i = 0; i < x.length; i++) max = Math.max(max, Math.abs(x[i] - y[i]));
    return max;
  }
  const ramp = Uint8Array.from(new Uint8Array(imageData), (_, i) =>
    i % 4 === 3 ? 255 : (i >> 2) % 256,
  ).buffer;
  const nextFrame = hd
    ? texture(width, height, 2591)
    : Uint8Array.from(new Uint8Array(imageData), (v, i) => (i % 4 === 3 ? 255 : (v + 109) & 255))
        .buffer;
  const checker = Uint8Array.from(new Uint8Array(imageData), (_, i) =>
    i % 4 === 3 ? 255 : ((i >> 2) & 1) * 255,
  ).buffer;
  // A shader compiled before the first GL draw must keep the same
  // half-float rounding and texture coordinates when GL warms up.
  if (!hd) {
    const { filterIndex } = await import("/packages/ditherer-filters/src/filters/index.ts");
    const name = "Anime Ink Lines";
    const chain = [
      {
        id: "cold",
        filterName: name,
        displayName: name,
        options: serializeOptions(filterIndex[name].defaults),
      },
    ];
    const first = {
      width,
      height,
      chain,
      imageData: ramp,
      webglAcceleration: true,
      wasmAcceleration: true,
      linearize: false,
      frameIndex: 0,
      isAnimating: true,
      hasVideoInput: true,
      stepOutputs: false,
      prevInputs: {},
      prevOutputs: {},
      emaMaps: {},
      degaussFrame: -2147483648,
    };
    const cold = await computeChain(first);
    await render(first);
    const warm = await computeChain(first);
    if (!cold || !warm || delta(cold.imageData, warm.imageData) !== 0)
      throw Error("WebGPU ink changed after initializing WebGL");
  }
  const failed = [];
  for (const linearize of [false, true]) {
    const excluded = [];
    let planned = 0,
      active = 0;
    for (const { filters, name } of CHAIN_PRESETS) {
      const chain = filters.map((f, i) => {
        const step = resolvePresetFilter(f);
        return {
          id: String(i),
          displayName: step.displayName,
          filterName: step.filter.name,
          options: serializeOptions(step.filter.options),
          mix: step.mix,
          branch: step.branch,
        };
      });
      const req = {
        width,
        height,
        chain,
        imageData,
        webglAcceleration: true,
        wasmAcceleration: true,
        linearize,
        frameIndex: 3,
        isAnimating: true,
        hasVideoInput: true,
        stepOutputs: false,
        prevInputs: {},
        prevOutputs: {},
        emaMaps: {},
        degaussFrame: -2147483648,
      };
      // A flat slate can hide a grade tie until a cut to fine texture.
      // Rim lighting can turn one rounded input channel into a visible edge.
      if (!hd && name === "Blue Hour Anime" && !linearize && planChain(req)) {
        const width = 1280,
          height = 720;
        const slate = new Uint8Array(width * height * 4);
        for (let i = 3; i < slate.length; i += 4) slate[i] = 255;
        const video = { ...req, width, height, imageData: slate.buffer };
        for (let i = 0; i < 8; i++) await render({ ...video, webgpu: true, frameIndex: i });
        const cut = { ...video, imageData: texture(width, height, 2591), frameIndex: 8 };
        const ref = await render(cut);
        let actual,
          error = 0;
        for (let i = 0; i < 8; i++) {
          actual = await render({ ...cut, webgpu: true, frameIndex: i + 8 });
          error = Math.max(error, delta(ref.imageData, actual.imageData));
        }
        if (error > 1) throw Error("720p grade after a black frame differs by " + error);
        console.log("bench: 720p grade after black", actual.stepTimes[0].backend, "max", error);
      }
      if (!planChain(req)) {
        if (
          hd &&
          (name === "Anime Cel" || name === "Neon City Anime" || name === "Anime Background")
        ) {
          for (let i = 0; i < 10; i++) await render({ ...req, webgpu: true });
          const cut = {
            ...req,
            imageData: name === "Anime Background" ? ramp : texture(width, height, 101),
            frameIndex: 4,
          };
          const ref = await render(cut);
          const result = await render({ ...cut, webgpu: true });
          if (!compatibleOutput(chain, width, height, result.imageData, ref.imageData))
            failed.push([name, linearize, "ink", delta(ref.imageData, result.imageData)]);
        }
        continue;
      }
      planned++;
      // Compare the glow on the very same Canvas strokes. A separate
      // redraw can use a different Canvas backing store after warmup.
      const vector = chain[0]?.filterName === "Vector Display";
      let raster;
      const cold = await render(req);
      const replay =
        vector ||
        chain.some(
          (e) => e.filterName === "Stable Dither" || e.filterName === "Reaction-Diffusion",
        );
      const candidate = replay ? null : await computeChain(req, true);
      const ref = await render(
        vector
          ? captureVector(req, (data) => {
              raster = data;
            })
          : req,
      );
      const direct = replay ? await computeChain(req, true, raster) : candidate;
      const error = direct ? delta(ref.imageData, direct.imageData) : Infinity;
      const matches = (a, b) => compatibleOutput(chain, width, height, a, b);
      if (!direct || !matches(direct.imageData, ref.imageData))
        excluded.push(name + " (" + (direct ? error : "guard") + ")");
      let chosen;
      for (let i = 0; i < 9; i++) await render({ ...req, webgpu: true });
      const comparison = vector ? await vectorComparison(req) : null;
      chosen = comparison?.result ?? (await render({ ...req, webgpu: true }));
      const warm = await render(req);
      if (!matches(chosen.imageData, comparison?.expected.imageData ?? ref.imageData))
        throw Error(
          name + " automatic result differs from reference using " + chosen.stepTimes[0].backend,
        );
      if (delta(ref.imageData, warm.imageData) > 1 || delta(cold.imageData, ref.imageData) > 1)
        console.log("bench: reference changed", name);
      if (chosen.stepTimes[0]?.backend === "WebGPU") {
        active++;
        // A calibration on one frame must hold when the next frame changes.
        // Each renderer advances its own hold counter or cellular grid.
        // Restart both at frame zero and include the first change of pose.
        const held = chain.some(
          (e) =>
            e.filterName === "Stop Motion" ||
            e.filterName === "Cellular Automata" ||
            e.filterName === "Reaction-Diffusion",
        );
        const reference = held ? chain.map((e, i) => ({ ...e, place: 16 + i })) : chain;
        const cuts = held
          ? [ramp, nextFrame, checker, nextFrame, checker, ramp, nextFrame, checker]
          : [ramp, nextFrame, checker];
        for (const [index, input] of cuts.entries()) {
          const changed = { ...req, imageData: input, frameIndex: held ? index : 4 + index };
          const { expected, result } = vector
            ? await vectorComparison(changed)
            : {
                expected: await render({ ...changed, chain: reference }),
                result: await render({ ...changed, webgpu: true }),
              };
          const difference = delta(expected.imageData, result.imageData);
          if (!matches(result.imageData, expected.imageData))
            failed.push([name, linearize, index, difference]);
        }
      }
    }
    console.log(
      "bench: looks",
      width,
      height,
      linearize ? "linear" : "sRGB",
      planned,
      "planned",
      planned - excluded.length,
      "within tolerance",
      active,
      "selected",
      JSON.stringify(excluded),
    );
  }
  if (failed.length) throw Error("Changed frame mismatch " + JSON.stringify(failed));
}
