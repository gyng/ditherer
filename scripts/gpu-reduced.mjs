// Use the app's canvas resize on odd dimensions. Check the finished frame
// and its actual thumbnail even if this adapter declines the timing trial.
self.onmessage = async ({ data: hd }) => {
  try {
    await reducedChecks(hd);
    self.postMessage({ done: true });
  } catch (error) {
    self.postMessage({ error: error.stack || String(error) });
  }
};

async function reducedChecks(hd) {
  const { filterIndex } = await import("/packages/ditherer-filters/src/filters/index.ts");
  const { createPalette, THEMES } = await import("/packages/ditherer-filters/src/palettes/user.ts");
  const { serializeOptions } = await import("/src/utils/serializeOptions.ts");
  const { runWorkerFilterRequest: run } =
    await import("/packages/ditherer-filters/src/workers/filterWorker.ts");
  const { drawReduced, reducedWork } =
    await import("/packages/ditherer-filters/src/gpu/reduced.ts");
  const { compatibleOutput } = await import("/packages/ditherer-filters/src/gpu/precision.ts");
  const photo = await createImageBitmap(
    await (await fetch("/test-assets/image/pepper.png")).blob(),
  );
  const width = hd ? 1281 : 643,
    height = hd ? 721 : 361;
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const thumbnail = new OffscreenCanvas(97, Math.round((97 * height) / width));
  const mini = thumbnail.getContext("2d", { willReadFrequently: true });
  let checked = 0,
    selected = 0;
  for (const [name, resolution, palette] of [
    ["Cluster Quantize", 0.5],
    ["Palette Optimizer", 0.35],
    ["Riemersma", hd ? 0.25 : 0.5],
    ["Floyd-Steinberg", 0.75],
    ["Fax Machine", 0.75],
    ["N-Candidate", 0.75, THEMES.WPLACE_COMPLETE],
  ]) {
    const options = serializeOptions({
      ...filterIndex[name].defaults,
      ...(palette && { palette: createPalette(palette) }),
    });
    const swatches = palette && new Set(palette.map(([r, g, b]) => r + (g << 8) + (b << 16)));
    const chain = [
      { id: "a", displayName: name, filterName: name, resolution, previewSize: 97, options },
    ];
    for (let i = 0; i < 12; i++) {
      ctx.drawImage(photo, -i * 2, 0, width + 40, height);
      const imageData = ctx.getImageData(0, 0, width, height).data.buffer;
      const request = {
        width,
        height,
        chain,
        imageData,
        frameIndex: i,
        isAnimating: true,
        stepOutputs: false,
        hasVideoInput: true,
        webglAcceleration: true,
        wasmAcceleration: true,
        linearize: false,
        convertGrayscale: false,
        prevInputs: {},
        prevOutputs: {},
        emaMaps: {},
        degaussFrame: -2147483648,
      };
      const work = reducedWork(request);
      if (!work) throw Error("Unsupported reduced " + name);
      const reference = await run(request);
      let verify;
      const candidate =
        i === 0
          ? await drawReduced(request, work, true, {
              validate: (check) => {
                verify = check;
              },
            })
          : await run({ ...request, webgpu: true });
      if (i === 0 && name === "Floyd-Steinberg" && !verify?.())
        throw Error("Floyd failed its check at working resolution " + resolution);
      if (
        !candidate ||
        candidate.width !== width ||
        candidate.height !== height ||
        candidate.bitmapEligible ||
        Object.keys(candidate.prevOutputs).length ||
        !compatibleOutput(chain, width, height, candidate.imageData, reference.imageData)
      )
        throw Error(name + " changed at " + resolution + " on frame " + i);
      if (
        swatches &&
        new Uint32Array(candidate.imageData).some((pixel) => !swatches.has(pixel & 0xffffff))
      )
        throw Error(name + " mixed swatches when restoring the picture");
      const { backend, ms, resizeMs } = candidate.stepTimes[0];
      if (backend === "WebGPU" && !(resizeMs >= 0 && resizeMs <= ms))
        throw Error(name + " lost the resize cost");
      const small = candidate.previews?.a;
      if (small?.width !== thumbnail.width || small?.height !== thumbnail.height)
        throw Error(name + " lost the pinned preview");
      ctx.putImageData(
        new ImageData(new Uint8ClampedArray(candidate.imageData), width, height),
        0,
        0,
      );
      mini.drawImage(canvas, 0, 0, thumbnail.width, thumbnail.height);
      const expected = mini.getImageData(0, 0, thumbnail.width, thumbnail.height).data;
      if (new Uint8Array(small.imageData).some((v, k) => v !== expected[k]))
        throw Error(name + " sampled the wrong resolution for the preview");
      if (i && candidate.stepTimes[0].backend === "WebGPU") selected++;
      checked++;
    }
  }
  photo.close();
  console.log(
    "bench: reduced filters",
    checked,
    "frames with previews,",
    selected,
    "automatic WebGPU draws",
  );
}
