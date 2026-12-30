// DCT ties on ramps, edge extension in a cut block, and macroblock history
// are separate contracts. A hold must copy the last committed RGB exactly.
export async function jpegChecks(hd = false) {
  const { computeChain } = await import("/packages/ditherer-filters/src/gpu/chain.ts");
  const { runWorkerFilterRequest: run } =
    await import("/packages/ditherer-filters/src/workers/filterWorker.ts");
  const { compatibleOutput } = await import("/packages/ditherer-filters/src/gpu/precision.ts");
  const { filterIndex } = await import("/packages/ditherer-filters/src/filters/index.ts");
  const { serializeOptions } = await import("/src/utils/serializeOptions.ts");
  const device = await import("/packages/ditherer-filters/src/gpu/device.ts");
  await device.gpuDevice();
  const { fallbackAdapter } = device;
  const name = "JPEG Artifact";
  let checks = 0;
  let seed = 2693;
  for (const [width, height] of hd
    ? [[1280, 720]]
    : [
        [96, 72],
        [193, 129],
        [512, 256],
      ]) {
    const noise = () =>
      Uint8Array.from({ length: width * height * 4 }, (_, i) => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return i % 4 === 3 ? 255 : seed >>> 24;
      }).buffer;
    const ramp = Uint8Array.from({ length: width * height * 4 }, (_, i) =>
      i % 4 === 3 ? 255 : (i >> 2) & 255,
    ).buffer;
    // These eight columns put the third AC coefficient on a half step.
    // Rounding it the other way changes a stripe in every repeated block.
    const bands = [224, 160, 64, 64, 0, 64, 224, 0];
    const stripes = { qualityLuma: 26, gridJitter: 0, corruptBurstChance: 0, mosquito: 0 };
    for (const settings of [
      {},
      { gridJitter: 0, corruptBurstChance: 0, mosquito: 0 },
      {
        qualityLuma: 1,
        subsampling: "444",
        deblock: 0.5,
        ringing: 1,
        gridJitter: 1,
        corruptBurstChance: 0.8,
        mosquito: 0.9,
      },
      { qualityLuma: 98, qualityChroma: 92, subsampling: "422", temporalHold: 0.73 },
      { temporalHold: 1, blockSize: 24, keyframeInterval: 4 },
      stripes,
    ]) {
      const options = serializeOptions({ ...filterIndex[name].defaults, ...settings });
      const chain = [{ id: "codec", displayName: name, filterName: name, options }];
      let prevOutputs = {};
      for (const frameIndex of settings === stripes ? [2] : [2, 3, 4, 19]) {
        const imageData =
          settings === stripes
            ? Uint8Array.from({ length: width * height * 4 }, (_, i) =>
                i % 4 === 3 ? 255 : bands[((i >> 2) % width) & 7],
              ).buffer
            : frameIndex === 2 || frameIndex === 4
              ? ramp
              : noise();
        const req = {
          chain,
          width,
          height,
          frameIndex,
          imageData,
          prevOutputs,
          prevInputs: {},
          emaMaps: {},
          hasVideoInput: true,
          isAnimating: true,
          linearize: false,
          stepOutputs: false,
          wasmAcceleration: true,
          webglAcceleration: true,
          degaussFrame: -2147483648,
        };
        const current = await computeChain(req);
        if (fallbackAdapter) {
          if (current) throw Error("Software adapter selected JPEG transform");
          return;
        }
        const expected = await run(req);
        const output = current?.prevOutputs?.codec?.imageData;
        if (!output || !compatibleOutput(chain, width, height, output, expected.imageData))
          throw Error("JPEG drift " + JSON.stringify({ width, height, frameIndex, settings }));
        if (settings.temporalHold === 1 && prevOutputs.codec) {
          const prev = new Uint32Array(prevOutputs.codec);
          const unchanged = new Uint32Array(output).every((v, i) => v === prev[i]);
          if (unchanged !== (frameIndex % 4 !== 0))
            throw Error("Unexpected hold at frame " + frameIndex);
        }
        prevOutputs = { codec: output };
        checks++;
      }
    }
  }
  console.log("bench: JPEG passes", checks);
}
