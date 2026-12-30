export async function advancedContractChecks(fft = true) {
  const { checkAdvancedSignals } = await import("/src/gl-smoke/contracts/advanced.ts");
  const { filterIndex } = await import("/packages/ditherer-filters/src/filters/index.ts");
  const { computeChain } = await import("/packages/ditherer-filters/src/gpu/chain.ts");
  const result = await checkAdvancedSignals(async (name, image, options) => {
    const out = await computeChain(
      {
        width: image.width,
        height: image.height,
        imageData: image.data.buffer,
        chain: [
          {
            id: "0",
            displayName: name,
            filterName: name,
            options: { ...filterIndex[name].defaults, ...options },
          },
        ],
        frameIndex: 0,
        wasmAcceleration: false,
        webglAcceleration: true,
        degaussFrame: -2147483648,
        isAnimating: false,
        linearize: false,
        stepOutputs: false,
        prevInputs: {},
        prevOutputs: {},
        emaMaps: {},
      },
      true,
    );
    if (!out || out.imageData.byteLength !== image.data.length)
      throw Error(`Missing WebGPU ${name}`);
    return new Uint8ClampedArray(out.imageData);
  }, fft);
  if (!result.ok) throw Error(result.reason);
  console.log(
    fft
      ? "bench: WebGPU FFT and automaton signals passed"
      : "bench: WebGPU automaton signals passed",
  );
}
