// Measure delivery through the real worker, including the frames that
// decide whether to switch. Keep rendering cadence separate from timers.
export async function playbackChecks(large = false) {
  const { compatibleOutput } = await import("/packages/ditherer-filters/src/gpu/precision.ts");
  const { createFilterWorker } =
    await import("/packages/ditherer-filters/src/workers/workerRPC.ts");
  const { filterIndex } = await import("/packages/ditherer-filters/src/filters/index.ts");
  const { serializeOptions } = await import("/src/utils/serializeOptions.ts");
  const median = (a) => a.slice().sort((x, y) => x - y)[Math.floor(a.length / 2)];
  const summary = (times) => [median(times), Math.max(...times)].map((n) => n.toFixed(1)).join("/");
  // A missing optional module otherwise looks like every trial lost.
  await import("/packages/ditherer-filters/src/gpu/route.ts");

  // Exercise the editor's snapshot, negotiation and presentation path on
  // changing frames, including the first frame after a renderer switch.
  async function editorPlayback(worker, request, pixels) {
    const { VideoTransfers, sendWorkerFrame } = await import("/src/context/videoTransfers.ts");
    const { width, height } = request;
    const make = () => {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      return canvas.getContext("2d", { willReadFrequently: true });
    };
    const source = make(),
      target = make();
    const policy = new VideoTransfers();
    const key = policy.key(width, height, request.chain, request.linearize);
    const frames = [pixels, pixels.map((v, i) => (i % 4 === 3 ? v : 255 - v))];
    const expected = [];
    for (const frame of frames) {
      const result = await worker.run({
        ...request,
        webgpu: false,
        frameIndex: 0,
        imageData: frame.buffer,
      });
      expected.push(new Uint8Array(result.imageData));
    }
    let prior,
      selected,
      images = 0;
    const baseline = [],
      automatic = [],
      after = [];
    const framesOn = 54;
    // Repeat the off measurement after playback. Even an unchanged
    // renderer can drift under sustained load.
    for (let i = -9; i < framesOn + 9; i++) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const index = i & 1;
      source.putImageData(
        new ImageData(new Uint8ClampedArray(frames[index].buffer), width, height),
        0,
        0,
      );
      const enabled = i >= 0 && i < framesOn;
      const tryBitmap = enabled && policy.next(key);
      const start = performance.now();
      const result = await sendWorkerFrame(
        source,
        {
          ...request,
          webgpu: enabled,
          frameIndex: i + 9,
          mediaTime: (i + 9) / 60,
          playbackTime: (i + 9) / 60,
        },
        [],
        worker.run,
        tryBitmap ? () => true : undefined,
      );
      if (result.bitmap) {
        try {
          target.drawImage(result.bitmap, 0, 0);
          images++;
        } finally {
          result.bitmap.close();
        }
      } else
        target.putImageData(
          new ImageData(new Uint8ClampedArray(result.imageData), width, height),
          0,
          0,
        );
      const elapsed = performance.now() - start;
      policy.record(key, tryBitmap, !!result.bitmapEligible, !!result.bitmap, elapsed);
      if (enabled) automatic.push(elapsed);
      else if (i < 0 && i >= -6) baseline.push(elapsed);
      else if (i >= framesOn + 3) after.push(elapsed);
      const mode = result.stepTimes[0].backend + (result.bitmap ? " bitmap" : " pixels");
      if (enabled) selected = mode;
      if (mode !== prior || i === framesOn - 1 || i === framesOn + 8) {
        const shown = target.getImageData(0, 0, width, height).data;
        if (shown.some((v, j) => v !== expected[index][j]) || result.previews?.["1"]?.width !== 96)
          throw Error("Editor transfer changed pixels or lost a preview at frame " + i);
      }
      prior = mode;
    }
    console.log(
      "bench: editor",
      width,
      "changing frames, median/peak ms reference",
      summary(baseline),
      "last 8",
      summary(automatic.slice(-8)),
      "reference after",
      summary(after),
      "bitmaps",
      images,
      "final",
      selected,
    );
  }
  for (const width of large ? [1920, 3840] : [640, 1280]) {
    const height = (width * 9) / 16;
    const bytes = new Uint8Array(width * height * 4);
    for (let i = 0; i < bytes.length; i++)
      bytes[i] = i % 4 === 3 ? 255 : (i * 41 + (i >>> 10) * 17) & 255;
    const worker = createFilterWorker();
    try {
      for (const [label, names, preview] of [
        ["spatial", ["Vignette", "Sharpen", "Pixelate"]],
        ["color", ["Brightness/Contrast", "Levels", "Sepia", "Curves"]],
        ["moving", ["Brightness/Contrast", "Vignette", "Sepia"]],
        ["dither", ["Ordered"]],
        ["diffusion", ["Floyd-Steinberg"]],
        ["curve", ["Riemersma"]],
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
          automatic = [],
          after = [];
        let expected,
          actual,
          first = 0,
          backend;
        // Repeating the same input keeps the reference and the frame sent
        // after asynchronous calibration directly comparable.
        // A cold worker can still be compiling at frame 24. Leave room
        // for confirmation and eight complete frames after a late switch.
        let frames = 36;
        for (let i = -9; i < frames + 9; i++) {
          await new Promise((resolve) => requestAnimationFrame(resolve));
          const imageData = bytes.slice().buffer;
          if (label === "moving" && i < frames) {
            // Keyframes or a mixer envelope can change values on every draw.
            const k = (i + 9) / frames;
            chain[0].options.brightness = 40 * k;
            chain[1].options.strength = 0.2 + 0.4 * k;
            chain[2].options.intensity = 0.9 - 0.6 * k;
          }
          // Hold the final parameters and clock for a like-for-like
          // reference on the same worker, discarding three return frames.
          const enabled = i >= 0 && i < frames;
          const frameIndex = Math.min(i, frames - 1) + 9;
          const start = performance.now();
          const result = await worker.run(
            {
              ...request,
              imageData,
              webgpu: enabled,
              frameIndex,
              mediaTime: frameIndex / 60,
              playbackTime: frameIndex / 60,
            },
            [imageData],
          );
          const elapsed = performance.now() - start;
          if (enabled) {
            automatic.push(elapsed);
            actual = new Uint8Array(result.imageData);
            backend = result.stepTimes[0].backend;
            if (!first && backend === "WebGPU") {
              first = i + 1;
              frames = Math.max(frames, first + 10);
            }
          } else if (i < 0 && i >= -6) {
            baseline.push(elapsed);
          } else if (i >= frames + 3) {
            after.push(elapsed);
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
        if (
          label === "diffusion" || label === "curve"
            ? !compatibleOutput(chain, width, height, actual.buffer, expected.buffer)
            : actual.some((v, i) => Math.abs(v - expected[i]) > (label === "moving" ? 2 : 1))
        )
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
          "reference after",
          summary(after),
          "first GPU frame",
          first || "none",
          "final",
          backend,
        );
        if (width >= 1280 && label === "packed") {
          const withPreview = chain.map((entry, i) =>
            i === 1 ? { ...entry, previewSize: 96 } : entry,
          );
          await editorPlayback(worker, { ...request, chain: withPreview }, bytes);
        }
      }
    } finally {
      worker.dispose();
    }
  }
}
