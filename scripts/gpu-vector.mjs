// Raster once per comparison. Canvas backing stores can antialias the
// same strokes differently even when the original and seed are identical.
export async function vectorChecks(hd = false) {
  const { CHAIN_PRESETS } = await import("/src/components/ChainList/presets.ts");
  const { resolvePresetFilter } = await import("/src/components/ChainList/randomLook.ts");
  const { serializeOptions } = await import("/src/utils/serializeOptions.ts");
  const { captureVector } = await import("/packages/ditherer-filters/src/gpu/vector.ts");
  const { computeChain } = await import("/packages/ditherer-filters/src/gpu/chain.ts");
  const { compatibleOutput } = await import("/packages/ditherer-filters/src/gpu/precision.ts");
  const { runWorkerFilterRequest: render } =
    await import("/packages/ditherer-filters/src/workers/filterWorker.ts");
  const { createFilterWorker } =
    await import("/packages/ditherer-filters/src/workers/workerRPC.ts");
  const image = new Image();
  image.src = "/og-image.jpg";
  await image.decode();
  const width = hd ? 1280 : 641,
    height = hd ? 720 : 359;
  const source = document.createElement("canvas");
  source.width = width;
  source.height = height;
  const ctx = source.getContext("2d", { willReadFrequently: true });
  const frames = [0, 1].map((n) => {
    ctx.drawImage(image, -31 * n, 0, width + 31, height);
    return ctx.getImageData(0, 0, width, height).data.buffer;
  });
  const median = (a) =>
    a
      .slice()
      .sort((x, y) => x - y)
      [a.length >> 1].toFixed(1);
  const client = createFilterWorker();
  try {
    for (const { name, filters } of CHAIN_PRESETS) {
      if (filters[0].name !== "Vector Display") continue;
      const chain = filters.map((f, i) => {
        const e = resolvePresetFilter(f);
        return {
          id: String(i),
          ...(i === 0 ? { previewSize: 96 } : {}),
          filterName: e.filter.name,
          displayName: e.displayName,
          options: serializeOptions(e.filter.options),
        };
      });
      const request = (i, previous) => ({
        chain,
        width,
        height,
        frameIndex: i,
        mediaTime: i / 30,
        playbackTime: i / 30,
        hasVideoInput: true,
        imageData: frames[i & 1],
        isAnimating: true,
        stepOutputs: false,
        shareFinalOutput: true,
        wasmAcceleration: true,
        webglAcceleration: true,
        linearize: true,
        convertGrayscale: false,
        prevInputs: {},
        prevOutputs: previous ? { 0: previous } : {},
        emaMaps: {},
        degaussFrame: -2147483648,
      });
      async function check(frame, previous) {
        let raster;
        const ref = await render(
          captureVector(frame, (data) => {
            raster = data;
          }),
        );
        if (!raster) throw Error("Missing raster for " + name);
        const result = await computeChain(
          { ...frame, prevOutputs: previous ? { 0: previous } : {} },
          true,
          raster,
        );
        const { width, height, frameIndex } = frame;
        if (
          !result ||
          result.previews?.[0]?.width !== 96 ||
          ref.previews?.[0]?.height !== result.previews?.[0]?.height
        )
          throw Error(name + " lost a preview at frame " + frameIndex);
        const cpu = ref.prevOutputs[0].imageData;
        const gpu = result.prevOutputs[0]?.imageData;
        if (
          !gpu ||
          !compatibleOutput([chain[0]], width, height, cpu, gpu) ||
          !compatibleOutput(chain, width, height, ref.imageData, result.imageData)
        )
          throw Error(name + " changed glow or history at frame " + frameIndex);
        return [cpu, gpu];
      }
      // Short, closely spaced traces expose a bias in the fractional
      // opacity of both halo draws that can disappear in a large frame.
      await check({
        ...request(3),
        width: 195,
        height: 129,
        imageData: Uint8Array.from({ length: 195 * 129 * 4 }, (_, i) =>
          i % 4 === 3 ? 255 : (Math.imul(i + 3, 2654435761) >>> 12) & 255,
        ).buffer,
      });
      // Feed each renderer its own completed history. A trail that rounds
      // upwards can creep away from the reference over repeated frames.
      let cpu, gpu;
      for (let i = 0; i < 7; i++) [cpu, gpu] = await check(request(i, cpu), gpu);
      const baseline = [],
        automatic = [];
      let previous, backend;
      for (let i = 0; i < 31; i++) {
        await new Promise((resolve) => requestAnimationFrame(resolve));
        const start = performance.now();
        const requestFrame = request(i, previous);
        const imageData = requestFrame.imageData.slice(0);
        const result = await client.run(
          { ...requestFrame, imageData, webgpu: i >= 7 },
          previous ? [imageData, previous] : [imageData],
        );
        const ms = performance.now() - start;
        if (i >= 7) automatic.push(ms);
        else if (i >= 2) baseline.push(ms);
        previous = result.prevOutputs[0]?.imageData;
        if (
          previous?.byteLength !== width * height * 4 ||
          result.stepTimes.length !== chain.length ||
          result.previews?.[0]?.width !== 96
        )
          throw Error(name + " dropped a step or trail");
        backend = result.stepTimes[0].backend;
      }
      console.log(
        "bench: vector",
        width,
        name,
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
