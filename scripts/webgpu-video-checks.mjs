// Runs inside Chromium. Exercise the transfer lists as well as WGSL, including
// odd-width inputs, a changed frame, partial previews and transparency fallback.
export async function videoChecks(adapter) {
  const fallbackOnly = !adapter;
  const { workerRPC, disposeFilterWorker } =
    await import("/packages/ditherer-filters/src/workers/workerRPC.ts");
  const { filterIndex } = await import("/packages/ditherer-filters/src/filters/index.ts");
  const { serializeOptions } = await import("/src/utils/serializeOptions.ts");
  const make = (w, h) => {
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    return canvas.getContext("2d", { willReadFrequently: true });
  };
  const chain = ["Invert", "Posterize", "Grayscale"].map((filterName, i) => ({
    filterName,
    id: String(i),
    displayName: filterName,
    options: serializeOptions(filterIndex[filterName].defaults),
  }));
  try {
    for (const [width, height] of [
      [131, 97],
      [640, 360],
      [1280, 720],
    ]) {
      const source = make(width, height),
        target = make(width, height);
      const data = source.createImageData(width, height);
      for (let i = 0; i < data.data.length; i++)
        data.data[i] = i % 4 === 3 ? 255 : (Math.imul(i + 3, 2654435761) >>> 15) & 255;
      source.putImageData(data, 0, 0);
      const request = {
        width,
        height,
        chain,
        webgpu: true,
        hasVideoInput: true,
        isAnimating: true,
        frameIndex: 0,
        stepOutputs: false,
        prevInputs: {},
        prevOutputs: {},
        emaMaps: {},
        convertGrayscale: false,
        wasmAcceleration: false,
        // Exercise the direct packed path independently of device timing.
        // webgpu-playback covers automatic selection with WebGL enabled.
        webglAcceleration: false,
        linearize: false,
        degaussFrame: -1,
      };
      async function render(req, useBitmap) {
        const t = performance.now();
        const inputBitmap = useBitmap ? await createImageBitmap(source.canvas) : null;
        const imageData = useBitmap
          ? new ArrayBuffer(0)
          : source.getImageData(0, 0, width, height).data.buffer;
        const result = await workerRPC(
          { ...req, imageData, ...(inputBitmap ? { inputBitmap } : {}) },
          [inputBitmap ?? imageData],
        );
        if (result.bitmap) {
          try {
            target.drawImage(result.bitmap, 0, 0);
          } finally {
            result.bitmap.close();
          }
        } else
          target.putImageData(
            new ImageData(new Uint8ClampedArray(result.imageData), width, height),
            0,
            0,
          );
        return { result, ms: performance.now() - t };
      }
      const read = () => target.getImageData(0, 0, width, height).data;
      for (let i = 0; i < 4; i++) {
        if (i === 3) source.clearRect(0, 0, 1, 1);
        else {
          source.fillStyle = "rgb(" + i * 83 + ",31,207)";
          source.fillRect(0, 0, 9, 5);
        }
        const req = {
          ...request,
          frameIndex: i,
          chain: chain.map((e, index) => (index === 1 && i === 2 ? { ...e, previewSize: 32 } : e)),
        };
        const reference = await render(fallbackOnly ? { ...req, webgpu: false } : req, false);
        const expected = read();
        const { result } = await render(req, true);
        if (!!result.bitmap !== (!fallbackOnly && i !== 3))
          throw Error("Bitmap fallback incorrect on " + width + " frame " + i);
        if (!!result.bitmapEligible !== (!!result.bitmap && !adapter?.fallback))
          throw Error("Incorrect bitmap trial advice on " + width + " frame " + i);
        if (
          i > 0 &&
          !!reference.result.bitmapEligible !== (!!adapter && !adapter.fallback && i !== 3)
        )
          throw Error("Incorrect pixel trial advice on " + width + " frame " + i);
        const received = read();
        const at = expected.findIndex((x, j) => x !== received[j]);
        if (at >= 0)
          throw Error(
            "Frame round trip changed " + at + " from " + expected[at] + " to " + received[at],
          );
        if (result.bitmap && result.imageData.byteLength) throw Error("Duplicate video readback");
        if (i === 2) {
          const small = result.previews?.["1"],
            original = reference.result.previews?.["1"];
          const referenceBytes = new Uint8Array(original?.imageData ?? 0);
          if (
            !small ||
            small.width !== 32 ||
            small.imageData.byteLength !== referenceBytes.length ||
            new Uint8Array(small.imageData).some((v, j) => v !== referenceBytes[j])
          )
            throw Error("Bitmap lost its step image");
          const fallback = await render({ ...req, webgpu: false }, false);
          const a = new Uint8Array(fallback.result.previews["1"].imageData);
          let sum = 0,
            peak = 0;
          for (let k = 0; k < a.length; k++) {
            const d = Math.abs(a[k] - referenceBytes[k]);
            sum += d;
            peak = Math.max(peak, d);
          }
          if (a.length !== referenceBytes.length || peak > 32 || sum > a.length)
            throw Error("Thumbnail differs from the existing worker at " + width);
          console.log("bench: thumbnail mean absolute error", width, sum / a.length);
        }
      }
      if (fallbackOnly) {
        console.log("bench: unaccelerated bitmap playback and previews match", width);
        continue;
      }
      if (width < 640) {
        // A preview or a bitmap switches the byte-only shader to the general
        // pipeline. Exercise every posterization boundary, including ties.
        for (let i = 0; i < data.data.length; i++)
          data.data[i] = i % 4 === 3 ? 255 : ((i >> 2) + (i % 4) * 33) & 255;
        source.putImageData(data, 0, 0);
        for (let levels = 2; levels <= 32; levels++) {
          const pair = [chain[0], { ...chain[1], options: { ...chain[1].options, levels } }];
          await render({ ...request, chain: pair, webgpu: false }, false);
          const expected = read();
          for (const [bitmap, preview] of [
            [false, false],
            [false, true],
            [true, false],
            [true, true],
          ]) {
            const { result } = await render(
              {
                ...request,
                chain: preview ? [{ ...pair[0], previewSize: 47 }, pair[1]] : pair,
              },
              bitmap,
            );
            const pixels = read();
            const first = expected.findIndex((value, i) => value !== pixels[i]);
            if (
              result.stepTimes[0].backend !== "WebGPU" ||
              !!result.bitmap !== bitmap ||
              !!result.previews?.[0] !== preview ||
              first !== -1
            )
              throw Error(
                "Posterize mismatch " +
                  JSON.stringify({
                    levels,
                    bitmap,
                    preview,
                    first,
                    expected: expected[first],
                    actual: pixels[first],
                  }),
              );
          }
        }
        // Asking for a preview must not fill absent channel flags from
        // picker defaults in an existing partial worker configuration.
        const partial = { ...chain[0], options: { invertR: true } };
        await render({ ...request, webgpu: false, chain: [partial, chain[1]] }, false);
        const pixels = read();
        for (const bitmap of [false, true]) {
          const { result } = await render(
            { ...request, chain: [{ ...partial, previewSize: 56 }, chain[1]] },
            bitmap,
          );
          const shown = read();
          if (!result.previews?.[0] || pixels.some((v, i) => v !== shown[i]))
            throw Error("Partial channel selection changed when a preview opened");
        }
        console.log("bench: video 31 Posterize levels matched with and without bitmap and preview");

        // Exercise the same renderer in this realm so we can destroy its
        // device between frames without adding a test command to the worker.
        const { runWorkerFilterRequest: draw } =
          await import("/packages/ditherer-filters/src/workers/filterWorker.ts");
        const { gpuDevice } = await import("/packages/ditherer-filters/src/gpu/device.ts");
        const frame = {
          ...request,
          imageData: data.data.buffer,
          chain: [{ ...chain[0], previewSize: 47 }, chain[1]],
        };
        const reference = await draw({ ...frame, webgpu: false });
        const warm = await draw(frame);
        const gpu = await gpuDevice();
        if (!gpu || warm.stepTimes[0].backend !== "WebGPU") throw Error("No device to reset");
        const interrupted = draw(frame);
        gpu.device.destroy();
        await gpu.device.lost;
        const during = await interrupted;
        const restored = await draw(frame);
        if (
          restored.stepTimes[0].backend !== "WebGPU" ||
          (await gpuDevice())?.device === gpu.device
        )
          throw Error("WebGPU did not resume on a new device");
        const same = (a, b) => {
          if (!a?.byteLength || a.byteLength !== b?.byteLength) return false;
          const expected = new Uint8Array(b);
          return new Uint8Array(a).every((v, i) => v === expected[i]);
        };
        for (const output of [warm, during, restored]) {
          // The two thumbnail samplers can differ at subpixel ties. Compare
          // each preview with the same renderer before the reset.
          const original = output.stepTimes[0].backend === "WebGPU" ? warm : reference;
          if (
            !same(output.imageData, reference.imageData) ||
            output.previews?.[0]?.width !== 47 ||
            !same(output.previews[0].imageData, original.previews[0].imageData)
          )
            throw Error("Lost pixels or preview during WebGPU device reset");
        }
        console.log(
          "bench: WebGPU device reset preserved pixels and preview via",
          during.stepTimes.find((step) => step.backend !== "Fused")?.backend,
        );
        continue;
      }
      source.putImageData(data, 0, 0);
      if (width === 640) {
        // A branch uses a full-size source and a mask while only its join
        // requests a thumbnail. No source or intermediate should be sent back.
        const branch = [
          chain[0],
          {
            ...chain[2],
            previewSize: 80,
            branch: {
              id: "source",
              from: "source",
              blend: "screen",
              mix: { strength: 0.8, mask: { by: "light", at: 0.45, soft: 0.2 } },
            },
          },
          { ...chain[0], id: "end" },
        ];
        const req = { ...request, webglAcceleration: true, chain: branch };
        await render({ ...req, webgpu: false }, false);
        const expected = read();
        const { computeChain } = await import("/packages/ditherer-filters/src/gpu/chain.ts");
        const inputBitmap = await createImageBitmap(source.canvas);
        try {
          const direct = await computeChain({ ...req, imageData: new ArrayBuffer(0), inputBitmap });
          if (!direct?.bitmap) throw Error("No branch bitmap");
          try {
            target.drawImage(direct.bitmap, 0, 0);
            const pixels = read();
            if (
              direct.imageData.byteLength ||
              Object.keys(direct.prevOutputs).length ||
              Object.keys(direct.previews ?? {}).join() !== "2" ||
              direct.previews["2"].width !== 80 ||
              expected.some((v, i) => Math.abs(v - pixels[i]) > 1)
            )
              throw Error("Branch bitmap mismatch");
          } finally {
            direct.bitmap.close();
          }
        } finally {
          inputBitmap.close();
        }
        // Also exercise the real worker, including devices that decline the
        // branch at calibration and replay the bitmap as ordinary pixels.
        for (let i = 0; i < 7; i++) await render(req, false);
        const { result } = await render(req, true);
        const pixels = read();
        if (
          result.previews?.["2"]?.width !== 80 ||
          expected.some((v, i) => Math.abs(v - pixels[i]) > 1)
        )
          throw Error("Branch worker mismatch");
        console.log(
          "bench: video branch, mask and preview passed",
          result.bitmap ? "bitmap" : "pixels",
        );
      }
      const times = [[], []];
      for (let i = 0; i < 14; i++) {
        source.fillStyle = "rgb(" + i * 9 + ",40,157)";
        source.fillRect(0, 0, 20, 23);
        for (const mode of i % 2 ? [0, 1] : [1, 0]) {
          const { ms, result } = await render(request, !!mode);
          if (!!mode !== !!result.bitmap) throw Error("Incorrect transport");
          if (i >= 3) times[mode].push(ms);
        }
      }
      console.log(
        "bench: video bytes / bitmap",
        width,
        JSON.stringify(times.map((t) => t.sort((a, b) => a - b)[5])),
      );
    }
  } finally {
    disposeFilterWorker();
  }
}
