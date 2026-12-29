// Measure delivery through the real worker, including the frames that
// decide whether to switch. Keep rendering cadence separate from timers.
export async function playbackChecks() {
  const { createFilterWorker } =
    await import("/packages/ditherer-filters/src/workers/workerRPC.ts");
  const { filterIndex } = await import("/packages/ditherer-filters/src/filters/index.ts");
  const { serializeOptions } = await import("/src/utils/serializeOptions.ts");
  const median = (a) => a.slice().sort((x, y) => x - y)[Math.floor(a.length / 2)];
  const summary = (times) => [median(times), Math.max(...times)].map((n) => n.toFixed(1)).join("/");
  for (const width of [640, 1280]) {
    const height = (width * 9) / 16;
    const bytes = Uint8Array.from({ length: width * height * 4 }, (_, i) =>
      i % 4 === 3 ? 255 : (i * 41 + (i >>> 10) * 17) & 255,
    );
    const worker = createFilterWorker();
    try {
      for (const [label, names, preview] of [
        ["spatial", ["Vignette", "Sharpen", "Pixelate"]],
        ["color", ["Brightness/Contrast", "Levels", "Sepia", "Curves"]],
        ["dither", ["Ordered"]],
        ["bloom", ["Bloom"]],
        ["packed", ["Invert", "Posterize", "Grayscale"]],
        ["preview", ["Vignette", "Sharpen", "Pixelate"], 96],
      ]) {
        const chain = names.map((filterName, i) => ({
          filterName,
          displayName: filterName,
          id: String(i),
          options: serializeOptions(filterIndex[filterName].defaults),
          ...(i === 1 && preview ? { previewSize: preview } : {}),
        }));
        const request = {
          width,
          height,
          chain,
          progress: true,
          isAnimating: true,
          hasVideoInput: true,
          webglAcceleration: true,
          wasmAcceleration: true,
          linearize: false,
          convertGrayscale: false,
          stepOutputs: false,
          shareFinalOutput: true,
          prevInputs: {},
          prevOutputs: {},
          emaMaps: {},
          degaussFrame: -1,
        };
        const baseline = [],
          automatic = [];
        let expected,
          actual,
          first = 0,
          backend;
        // Repeating the same input keeps the reference and the frame sent
        // after asynchronous calibration directly comparable.
        // A cold worker can still be compiling at frame 24. Leave room
        // for confirmation and eight complete frames after a late switch.
        let frames = 36;
        for (let i = -9; i < frames; i++) {
          await new Promise((resolve) => requestAnimationFrame(resolve));
          const imageData = bytes.slice().buffer;
          const start = performance.now();
          const result = await worker.run(
            {
              ...request,
              imageData,
              webgpu: i >= 0,
              frameIndex: i + 9,
              mediaTime: (i + 9) / 60,
              playbackTime: (i + 9) / 60,
            },
            [imageData],
          );
          const elapsed = performance.now() - start;
          if (i >= 0) {
            automatic.push(elapsed);
            actual = new Uint8Array(result.imageData);
            backend = result.stepTimes[0].backend;
            if (!first && backend === "WebGPU") {
              first = i + 1;
              frames = Math.max(frames, first + 10);
            }
          } else if (i >= -6) {
            baseline.push(elapsed);
            expected = new Uint8Array(result.imageData);
          }
          if (
            result.imageData.byteLength !== bytes.length ||
            Object.keys(result.prevOutputs).length ||
            result.previews?.["1"]?.width !== preview
          ) {
            throw Error("Bad video frame or preview in " + label);
          }
        }
        if (actual.some((v, i) => Math.abs(v - expected[i]) > 1))
          throw Error("Changed playback pixels in " + label);
        console.log(
          "bench: playback",
          width,
          label,
          "median/peak ms",
          "reference",
          summary(baseline),
          "first 16",
          summary(automatic.slice(0, 16)),
          "last 8",
          summary(automatic.slice(-8)),
          "first GPU frame",
          first || "none",
          "final",
          backend,
        );
      }
    } finally {
      worker.dispose();
    }
  }
}
