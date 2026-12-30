export async function colorContractChecks() {
  const { checkColorRamps } = await import("/src/gl-smoke/contracts/color.ts");
  const { filterIndex } = await import("/packages/ditherer-filters/src/filters/index.ts");
  const { computeChain } = await import("/packages/ditherer-filters/src/gpu/chain.ts");
  const { computeColor } = await import("/packages/ditherer-filters/src/utils/webgpu.ts");
  const result = await checkColorRamps(async (input, steps, linearize) => {
    const chain = steps.map(({ filter, options }, i) => ({
      filterName: filter,
      displayName: filter,
      id: String(i),
      options: { ...filterIndex[filter].defaults, ...options },
    }));
    const out = await computeChain(
      {
        width: input.length / 4,
        height: 1,
        imageData: input.buffer,
        chain,
        frameIndex: 0,
        wasmAcceleration: false,
        webglAcceleration: true,
        degaussFrame: -2147483648,
        isAnimating: false,
        linearize,
        stepOutputs: false,
        prevInputs: {},
        prevOutputs: {},
        emaMaps: {},
      },
      true,
    );
    if (!out || out.imageData.byteLength !== input.length) throw Error("Missing WebGPU color ramp");
    const data = new Uint8ClampedArray(out.imageData);
    if (chain[0].filterName === "Posterize") {
      const packed = await computeColor(
        input.buffer,
        [{ kind: "posterize", levels: chain[0].options.levels }],
        false,
      );
      if (!packed || new Uint8Array(packed[0]).some((v, i) => v !== data[i]))
        throw Error("Packed posterization differs");
    }
    return data;
  });
  if (!result.ok) throw Error(result.reason);
  console.log("bench: WebGPU color and packed posterization ramps passed");
}
