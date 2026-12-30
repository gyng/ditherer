// Use independent chain slots so a good reference frame cannot hide a
// dropped, duplicated or prematurely committed entry in the GPU queue.
export async function delayChecks() {
  const { runWorkerFilterRequest: run } =
    await import("/packages/ditherer-filters/src/workers/filterWorker.ts");
  const { computeChain } = await import("/packages/ditherer-filters/src/gpu/chain.ts");
  const width = 193,
    height = 127;
  const delay = (place, frames) => ({
    filterName: "Delay",
    displayName: "Delay",
    id: String(place),
    place,
    options: { frames },
  });
  const entry = (base, strength) => [
    { ...delay(base, 2), branch: { id: "a", mix: { strength } }, previewSize: 64 },
    { ...delay(base + 1, 5), branch: { id: "b", from: "source", mix: { strength: 0.3 } } },
  ];
  const picture = (frame) =>
    Uint8Array.from({ length: width * height * 4 }, (_, i) =>
      i % 4 === 3 ? 255 : (i * 7 + frame * 31 + (i >> 9)) & 255,
    ).buffer;
  const sequence = [
    0, 1, 2, 3, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 4, 5, 6, 14, 15, 16, 17, 18, 19,
  ];
  for (const [i, frameIndex] of sequence.entries()) {
    // Change strength without resetting either history. The remaining 10%
    // of the original picture lands on a byte tie in Canvas.
    const strength = i < 10 ? 0.45 : 0.9;
    const req = {
      width,
      height,
      chain: entry(20, strength),
      imageData: picture(frameIndex),
      frameIndex,
      isAnimating: i !== 4,
      stepOutputs: i % 2 === 0,
      webglAcceleration: true,
      wasmAcceleration: true,
      linearize: false,
      convertGrayscale: false,
      hasVideoInput: true,
      prevInputs: {},
      prevOutputs: {},
      emaMaps: {},
      degaussFrame: -2147483648,
    };
    const expected = await run({ ...req, chain: entry(10, strength) });
    if (i === 6) await computeChain({ ...req, imageData: picture(97), frameIndex: 0 }, true);
    const actual = i % 4 === 0 || !req.isAnimating ? await run(req) : await computeChain(req);
    function compare(a, b, output = "result") {
      const label = `Delay ${output} on draw ${i} at frame ${frameIndex}`;
      if (!a || a.byteLength !== b.byteLength)
        throw Error(
          `${label}: expected ${b.byteLength} bytes, got ${a?.byteLength ?? "no output"}`,
        );
      const bytes = new Uint8Array(b);
      const rendered = new Uint8Array(a);
      const j = rendered.findIndex((v, index) => v !== bytes[index]);
      if (j !== -1) throw Error(`${label}: byte ${j} expected ${bytes[j]}, got ${rendered[j]}`);
    }
    compare(actual?.imageData, expected.imageData);
    if (req.stepOutputs)
      compare(actual.prevOutputs["20"].imageData, expected.prevOutputs["10"].imageData, "step");
    else if (actual.previews?.["20"]?.width !== 64) throw Error("Delay preview missing");
    if (i === sequence.length - 1) {
      // Moving another branch into the same position must never reveal
      // the last branch's pixels, even on already calibrated settings.
      for (const [slot, render] of [
        [10, run],
        [20, computeChain],
      ]) {
        const draw = (n) =>
          render({
            ...req,
            frameIndex: frameIndex + n,
            imageData: picture(frameIndex + n),
            chain: [{ ...delay(slot, 1), id: "replacement" }],
          });
        const first = await draw(1);
        const second = await draw(2);
        compare(first?.imageData, picture(frameIndex + 1), "first replacement frame");
        compare(second?.imageData, picture(frameIndex + 1), "second replacement frame");
      }
    }
  }
  console.log(
    "bench: Delay matched across",
    sequence.length,
    "branch draws, including a discarded trial, pause and seeks",
  );
}
