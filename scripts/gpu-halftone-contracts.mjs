export async function halftoneContractChecks() {
  const { halftoneSamples } = await import("/src/gl-smoke/contracts/halftone.ts");
  const { computeChain } = await import("/packages/ditherer-filters/src/gpu/chain.ts");
  const { filterIndex } = await import("/packages/ditherer-filters/src/filters/index.ts");
  const { serializeOptions } = await import("/src/utils/serializeOptions.ts");
  const errors = [];
  for (const { name, width, height, input, options, linear, check } of halftoneSamples()) {
    const out = await computeChain(
      {
        width,
        height,
        imageData: input.buffer,
        chain: [
          {
            id: "dots",
            filterName: "Halftone",
            displayName: "Halftone",
            options: serializeOptions({ ...filterIndex.Halftone.defaults, ...options }),
          },
        ],
        frameIndex: 0,
        wasmAcceleration: false,
        webglAcceleration: true,
        degaussFrame: -2147483648,
        isAnimating: false,
        linearize: linear,
        stepOutputs: false,
        prevInputs: {},
        prevOutputs: {},
        emaMaps: {},
      },
      true,
    );
    const reason = out ? check(new Uint8ClampedArray(out.imageData)) : "no compute result";
    if (reason) errors.push(`${name}: ${reason}`);
  }
  if (errors.length) throw Error("Halftone " + errors.join(", "));
  console.log("bench: WebGPU Halftone cell means and output inks passed");
}
