// Check the selected backend on a changing scene. A flat opening frame
// hides rounding differences at color and geometry boundaries.
export async function transitionChecks() {
  const { runWorkerFilterRequest: render } =
    await import("/packages/ditherer-filters/src/workers/filterWorker.ts");
  const { compatibleOutput } = await import("/packages/ditherer-filters/src/gpu/precision.ts");
  const { supported, temporal } = await import("/packages/ditherer-filters/src/gpu/registry.ts");
  const { filterIndex } = await import("/packages/ditherer-filters/src/filters/index.ts");
  const { THEMES } = await import("/packages/ditherer-filters/src/palettes/user.ts");
  const { user } = await import("/packages/ditherer-filters/src/palettes/index.ts");
  const { serializeOptions } = await import("/src/utils/serializeOptions.ts");
  const width = 193,
    height = 129;
  let seed = 2591;
  function picture(sample) {
    return Uint8Array.from({ length: width * height * 4 }, (_, i) => {
      const byte = sample(i);
      return i % 4 === 3 ? 255 : byte;
    }).buffer;
  }
  const intro = picture(() => 0);
  const scenes = [
    picture((i) => (i >> 2) % 256),
    picture((i) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return i < 1024 ? i >> 2 : seed >>> 24;
    }),
    picture((i) => (Math.imul(i + 3, 2654435761) >>> 12) & 255),
    picture((i) => {
      // One-pixel rows, columns and a checker stress each sampler axis.
      const x = (i >> 2) % width,
        y = Math.floor((i >> 2) / width);
      return ((i % 4 === 0 ? x : i % 4 === 1 ? y : x + y) & 1) * 255;
    }),
  ];
  const { diffusionKernels } = await import("/packages/ditherer-filters/src/gpu/diffusion.ts");
  const cases = [...supported]
    .filter((name) => !temporal(name))
    .map((name) => [
      name,
      diffusionKernels.has(name)
        ? { serpentine: false }
        : name === "Riemersma"
          ? { errorStrength: 0 }
          : name === "Glitch"
            ? { format: "IMAGE_BMP" }
            : {},
    ]);
  for (const name of [...diffusionKernels.keys(), "Riemersma"]) cases.push([name, {}]);
  for (const name of ["Quantize", "Ordered"]) {
    for (const colorDistanceAlgorithm of ["RGB", "RGB_APPROX", "LAB", "OKLAB", "HSV"]) {
      const colors = colorDistanceAlgorithm.startsWith("RGB") ? THEMES.CGA : THEMES.WPLACE_SIMPLE;
      cases.push([name, { palette: { ...user, options: { colors, colorDistanceAlgorithm } } }]);
    }
  }
  const failed = [];
  let gpu = 0;
  for (const linearize of [false, true]) {
    for (const [filterName, settings] of cases) {
      const options = serializeOptions({ ...filterIndex[filterName].defaults, ...settings });
      const request = {
        width,
        height,
        linearize,
        chain: [{ id: "0", filterName, displayName: filterName, options }],
        stepOutputs: false,
        isAnimating: true,
        hasVideoInput: true,
        webglAcceleration: true,
        wasmAcceleration: true,
        convertGrayscale: false,
        prevInputs: {},
        prevOutputs: {},
        emaMaps: {},
        degaussFrame: -2147483648,
      };
      for (let frameIndex = 0; frameIndex < 6; frameIndex++)
        await render({ ...request, imageData: intro, frameIndex, webgpu: true });
      const tag = [
        filterName,
        settings.palette?.options.colorDistanceAlgorithm,
        linearize ? "linear" : "sRGB",
      ]
        .filter(Boolean)
        .join(" ");
      for (const [index, imageData] of scenes.entries()) {
        const frame = { ...request, imageData, frameIndex: index + 6 };
        const result = await render({ ...frame, webgpu: true });
        if (result.stepTimes[0]?.backend !== "WebGPU") continue;
        gpu++;
        const ref = await render(frame);
        const a = new Uint8Array(result.imageData),
          b = new Uint8Array(ref.imageData);
        let max = 0,
          count = 0;
        for (let i = 0; i < b.length; i++) {
          const diff = Math.abs(a[i] - b[i]);
          if (diff > 1) count++;
          max = Math.max(max, diff);
        }
        if (
          result.width !== ref.width ||
          result.height !== ref.height ||
          !compatibleOutput(request.chain, ref.width, ref.height, result.imageData, ref.imageData)
        ) {
          console.log("bench: transition mismatch", tag, index, max, count);
          failed.push(tag);
          break;
        }
      }
    }
  }
  console.log("bench: changed scenes", cases.length * 2, "settings", gpu, "WebGPU frames");
  if (!gpu) throw Error("No changed frames reached WebGPU");
  if (failed.length) throw Error("Changed scene mismatch " + JSON.stringify(failed));
}
