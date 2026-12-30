// Check the whole worker response across the pulse boundary and through a
// sensor resize. Exercise both forced compute and a normal renderer choice.
export async function cameraChecks(hd = false) {
  const { filterIndex } = await import("/packages/ditherer-filters/src/filters/index.ts");
  const { serializeOptions } = await import("/src/utils/serializeOptions.ts");
  const { runWorkerFilterRequest: run } =
    await import("/packages/ditherer-filters/src/workers/filterWorker.ts");
  const { computeChain, planChain } = await import("/packages/ditherer-filters/src/gpu/chain.ts");
  const { compatibleOutput } = await import("/packages/ditherer-filters/src/gpu/precision.ts");
  const median = (a) => a.sort((x, y) => x - y)[a.length >> 1].toFixed(1);
  for (const [width, height] of hd
    ? [
        [1280, 720],
        [1920, 1080],
      ]
    : [
        [193, 127],
        [640, 360],
      ]) {
    let seed = 410;
    const noise = Uint8Array.from({ length: 4 * width * height }, (_, i) => {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
      return i % 4 === 3 ? 255 : seed >>> 24;
    });
    const gradient = noise.map((v, i) =>
      i % 4 === 3 ? v : (((i >> 2) % width) * 255) / (width - 1),
    );
    const check = noise.map((_, i) =>
      i % 4 === 3 || (((i >> 2) % width) ^ Math.floor((i >> 2) / width)) & 1 ? 255 : 0,
    );
    const frames = [noise, gradient, check, noise].map((v) => v.buffer);
    for (const name of ["CRT Degauss", "Mavica FD7"]) {
      const crt = name === "CRT Degauss";
      const count = crt ? 45 : 20;
      const times = [[], [], []];
      let selected = 0;
      for (let i = -1; i <= count; i++) {
        const active = i >= 0 && i < count;
        const frameIndex = 100 + i;
        const imageData = frames[(i + 1) % frames.length];
        const extra = crt ? { duration: count, ...(active ? { _crtBurstFrame: 100 } : {}) } : {};
        const options = serializeOptions({ ...filterIndex[name].defaults, ...extra });
        const entry = { id: "camera", displayName: name, filterName: name, options };
        const req = {
          width,
          height,
          imageData,
          frameIndex,
          chain: [entry],
          hasVideoInput: true,
          isAnimating: true,
          stepOutputs: false,
          wasmAcceleration: true,
          webglAcceleration: true,
          convertGrayscale: false,
          linearize: false,
          prevInputs: {},
          prevOutputs: {},
          emaMaps: {},
          degaussFrame: -1,
        };
        if (crt && !active) {
          const idle = await run({ ...req, webgpu: true });
          const source = new Uint32Array(imageData);
          if (
            planChain(req) ||
            idle.stepTimes[0].backend === "WebGPU" ||
            !new Uint32Array(idle.imageData).every((v, k) => v === source[k])
          )
            throw Error("Idle CRT Degauss changed its source or attempted a GPU draw");
          continue;
        }
        const results = [];
        for (const k of i % 2 ? [1, 0, 2] : [0, 2, 1]) {
          const start = performance.now();
          const result = k === 1 ? await computeChain(req) : await run({ ...req, webgpu: k === 2 });
          if (
            !result ||
            result.width !== width ||
            result.height !== height ||
            Object.keys(result.prevInputs).length ||
            Object.keys(result.prevOutputs).length ||
            Object.keys(result.emaMaps).length
          )
            throw Error(name + " changed response shape at frame " + i);
          if (i >= count - 9 && i < count) {
            times[k].push(performance.now() - start);
            if (k === 2 && result.stepTimes[0].backend === "WebGPU") selected++;
          }
          results[k] = result;
        }
        for (const k of [1, 2]) {
          if (
            !compatibleOutput(req.chain, width, height, results[k].imageData, results[0].imageData)
          )
            throw Error(name + " diverged at " + width + " on frame " + i + " path " + k);
        }
        if (i === 5 || i === count - 1) {
          const pinned = { ...req, chain: [{ ...entry, previewSize: 96 }] };
          const trial = await computeChain(pinned, true);
          const ref = await run(pinned);
          const thumb = trial?.previews?.camera;
          const original = ref.previews?.camera;
          if (
            !thumb ||
            !original ||
            thumb.width !== 96 ||
            thumb.height !== original.height ||
            !compatibleOutput(
              pinned.chain,
              thumb.width,
              thumb.height,
              thumb.imageData,
              original.imageData,
            )
          )
            throw Error(name + " pinned preview differed at " + width + " on frame " + i);
        }
      }
      console.log(
        "bench:",
        name,
        width,
        "reference / compute / auto median ms",
        times.map(median).join(" / "),
        "WebGPU",
        selected + "/9",
      );
    }
  }
}
