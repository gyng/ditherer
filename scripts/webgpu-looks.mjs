// Verify the same serialized chains the editor sends for bundled looks.
// Count the cases excluded by the runtime parity gate separately from ports.
export async function lookChecks(hd = false) {
  const { CHAIN_PRESETS } = await import("/src/components/ChainList/presets.ts");
  const { resolvePresetFilter } = await import("/src/components/ChainList/randomLook.ts");
  const { serializeOptions } = await import("/src/utils/serializeOptions.ts");
  const { planChain, computeChain } = await import("/packages/ditherer-filters/src/gpu/chain.ts");
  const { runWorkerFilterRequest: render } =
    await import("/packages/ditherer-filters/src/workers/filterWorker.ts");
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
        stepOutputs: false,
        prevInputs: {},
        prevOutputs: {},
        emaMaps: {},
        degaussFrame: -1,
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
      if (!planChain(req)) continue;
      planned++;
      const direct = await computeChain(req);
      // A guard may explicitly decline ambiguous pixels on this frame.
      const cold = await render(req);
      const ref = await render(req);
      const error = direct ? delta(ref.imageData, direct.imageData) : Infinity;
      if (error > 1) excluded.push(name + " (" + (direct ? error : "guard") + ")");
      let chosen;
      for (let i = 0; i < 7; i++) chosen = await render({ ...req, webgpu: true });
      const warm = await render(req);
      if (delta(ref.imageData, chosen.imageData) > 1)
        throw Error(
          name + " automatic result differs from reference using " + chosen.stepTimes[0].backend,
        );
      if (delta(ref.imageData, warm.imageData) > 1 || delta(cold.imageData, ref.imageData) > 1)
        console.log("bench: reference changed", name);
      if (chosen.stepTimes[0]?.backend === "WebGPU") {
        active++;
        // A calibration on one frame must hold when the next frame changes.
        for (const [index, input] of [ramp, nextFrame, checker].entries()) {
          const changed = { ...req, imageData: input, frameIndex: 4 + index };
          const expected = await render(changed);
          const result = await render({ ...changed, webgpu: true });
          const difference = delta(expected.imageData, result.imageData);
          if (difference > 1) failed.push([name, linearize, index, difference]);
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
