// Exercise a hard cut, bright traces over black and the 256-frame noise
// wrap with independent afterglow for WebGL, WebGPU and the live worker.
export async function scopeChecks(hd = false) {
  const { createFilterWorker } =
    await import("/packages/ditherer-filters/src/workers/workerRPC.ts");
  const { computeChain } = await import("/packages/ditherer-filters/src/gpu/chain.ts");
  const { filterIndex } = await import("/packages/ditherer-filters/src/filters/index.ts");
  const { serializeOptions } = await import("/src/utils/serializeOptions.ts");
  const width = hd ? 1280 : 193,
    height = hd ? 720 : 129;
  const bytes = width * height * 4;
  let seed = 77;
  const noise = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 24;
  const frames = [noise, () => 0, (i) => (i >> 2) & 255, (i) => ((i >> 2) & 1) * 255].map(
    (value) => Uint8Array.from({ length: bytes }, (_, i) => (i % 4 === 3 ? 255 : value(i))).buffer,
  );
  const median = (a) =>
    a
      .slice(-8)
      .sort((a, b) => a - b)[4]
      .toFixed(1);
  const client = createFilterWorker();
  try {
    for (const [name, settings] of [
      ["Oscilloscope", {}],
      ["Oscilloscope", { display: "TRACE", phosphor: "BLUE", persistence: 1, bloom: 0 }],
      [
        "Oscilloscope",
        {
          display: "PARADE",
          phosphor: "AMBER",
          beamWidth: 0.5,
          graticuleDivs: 7,
          persistence: 0.9,
        },
      ],
      ["Vectorscope", {}],
      ["Vectorscope", { layout: "CORNER", trace: "GREEN" }],
      ["Black Glass Vectorscope", {}],
      ["Black Glass Vectorscope", { layout: "CORNER", trace: "CYAN" }],
    ]) {
      const historyNeeded = name === "Oscilloscope";
      const label =
        name + " " + (settings.display ?? settings.layout ?? (historyNeeded ? "WAVEFORM" : "FULL"));
      const options = serializeOptions({ ...filterIndex[name].defaults, ...settings });
      const chain = [{ id: "scope", displayName: name, filterName: name, options }];
      const elapsed = [[], []];
      const previous = [];
      let backend,
        maxDelta = 0;
      for (let i = 0; i < 20; i++) {
        const source = frames[i % frames.length];
        const request = (prior) => ({
          chain: !historyNeeded && !i ? [{ ...chain[0], previewSize: 64 }] : chain,
          width,
          height,
          imageData: source,
          frameIndex: 251 + i,
          mediaTime: i / 30,
          playbackTime: i / 30,
          hasVideoInput: true,
          isAnimating: true,
          stepOutputs: false,
          shareFinalOutput: true,
          wasmAcceleration: true,
          webglAcceleration: true,
          linearize: true,
          convertGrayscale: false,
          prevInputs: {},
          prevOutputs: prior ? { scope: prior } : {},
          emaMaps: {},
          degaussFrame: -2147483648,
        });
        // Include the worker transfers. Give the worker a chance to finish
        // its deferred trial after it replies with the current frame.
        await new Promise((resolve) => requestAnimationFrame(resolve));
        for (let j = 0; j < (i < 8 ? 3 : 2); j++) {
          const prior = historyNeeded ? previous[j] : undefined;
          const frame = request(prior);
          let result;
          if (j === 2) result = await computeChain(frame, true);
          else {
            const start = performance.now();
            const imageData = source.slice(0);
            result = await client.run(
              { ...frame, imageData, webgpu: j === 1 },
              prior ? [imageData, prior] : [imageData],
            );
            elapsed[j].push(performance.now() - start);
            if (j === 1) backend = result.stepTimes[0].backend;
          }
          const history = result?.prevOutputs.scope;
          if (
            historyNeeded &&
            (history?.width !== width ||
              history.height !== height ||
              history.imageData.byteLength !== bytes ||
              history.imageData !== result.imageData)
          )
            throw Error(label + " lost the display at frame " + i);
          if (!historyNeeded) {
            if (history || !result || result.imageData.byteLength !== bytes)
              throw Error(label + " frame shape");
            const preview = result.previews?.scope;
            if (
              !i &&
              (preview?.width !== 64 || preview.imageData.byteLength !== 64 * preview.height * 4)
            )
              throw Error(label + " preview shape");
          }
          previous[j] = result.imageData;
          if (j === 0) continue;
          const ref = new Uint8Array(previous[0]);
          const output = new Uint8Array(previous[j]);
          for (let k = 0; k < bytes; k++) {
            const delta = Math.abs(output[k] - ref[k]);
            if (delta > (historyNeeded ? 1 : 2) || (k % 4 === 3 && output[k] !== 255))
              throw Error(
                label +
                  " changed at frame " +
                  i +
                  ", byte " +
                  k +
                  " by " +
                  delta +
                  " on " +
                  result.stepTimes[0].backend,
              );
            maxDelta = Math.max(maxDelta, delta);
          }
        }
      }
      console.log(
        "bench: scope",
        width,
        label,
        "reference",
        median(elapsed[0]),
        "automatic",
        median(elapsed[1]),
        "ms",
        backend,
        "max channel change",
        maxDelta,
      );
    }
  } finally {
    client.dispose();
  }
}
