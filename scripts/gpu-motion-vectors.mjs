// The motion field is itself feedback. Compare the integer search as well
// as the image, including alpha, a delayed comparison and one frame on GL.
export async function motionChecks(hd = false) {
  const { runWorkerFilterRequest: run } =
    await import("/packages/ditherer-filters/src/workers/filterWorker.ts");
  const { planChain, computeChain } = await import("/packages/ditherer-filters/src/gpu/chain.ts");
  const { captureMotion } = await import("/packages/ditherer-filters/src/gpu/motionVectors.ts");
  const { execute } = await import("/packages/ditherer-filters/src/gpu/device.ts");
  const { readMotion } = await import("/packages/ditherer-filters/src/gl/motionSearch.ts");
  const { motionFieldTexture } =
    await import("/packages/ditherer-filters/src/utils/motionField.ts");
  const name = "Motion Vectors";
  const width = hd ? 1280 : 193,
    height = hd ? 720 : 127;
  const bytes = width * height * 4;
  let seed = 5324;
  const image = Uint8ClampedArray.from({ length: bytes }, (_, i) => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return i % 4 === 3 ? 255 : seed >>> 24;
  });
  const shift = (input, dx, dy) =>
    input.map((_, i) => input[(i + bytes + 4 * (dy * width + dx)) % bytes]);
  const mask = image.map((_, i) => (i % 4 === 3 || ((i >> 2) % width) % 2 ? 255 : 0));
  const pictures = [
    image,
    image,
    shift(image, -3, 2),
    shift(image, 6, -6),
    mask,
    shift(mask, 1, 0),
    image.map((v, i) => (i % 4 === 3 ? 255 : 255 - v)),
    shift(image, 2, 3),
  ];
  const base = {
    width,
    height,
    isAnimating: true,
    hasVideoInput: true,
    stepOutputs: false,
    webglAcceleration: true,
    wasmAcceleration: true,
    linearize: false,
    convertGrayscale: false,
    emaMaps: {},
    degaussFrame: -1,
  };
  function equal(a, b, where) {
    if (!a || !b || a.byteLength !== b.byteLength) throw Error("Missing or resized " + where);
    const actual = new Uint32Array(a),
      expected = new Uint32Array(b);
    for (let i = 0; i < actual.length; i++)
      if (actual[i] !== expected[i]) throw Error(where + " differs at " + i);
  }
  const median = (x) => x.sort((a, b) => a - b)[x.length >> 1].toFixed(1);
  for (const display of ["OVERLAY", "TRAILS", "ARROWS", "HEAT", "HEAT_ARROWS"]) {
    const pinned = display === "TRAILS";
    const times = [[], [], []],
      prior = [{}, {}, {}];
    let chosen = 0,
      replay;
    const count = 19;
    for (let frameIndex = 0; frameIndex < count; frameIndex++) {
      const imageData = pictures[frameIndex % pictures.length].buffer;
      const results = [];
      for (const k of frameIndex % 2 ? [1, 0, 2] : [0, 2, 1]) {
        const id = display + k;
        const req = {
          ...base,
          imageData,
          frameIndex,
          webgpu: k === 2,
          chain: [
            {
              filterName: name,
              displayName: name,
              id,
              options: { display },
              ...(pinned ? { previewSize: 84 } : {}),
            },
          ],
          prevInputs: {},
          prevOutputs: {},
          ...prior[k],
        };
        if (k === 1 && frameIndex === 3) replay = captureMotion(req);
        // A new entry has no prior picture. Also switch back to GL in motion.
        const force = k === 1 && frameIndex !== 0 && frameIndex !== 4;
        const start = performance.now();
        const result = force ? await computeChain(req) : await run(req);
        if (!result) throw Error("No " + display + " frame " + frameIndex + " on path " + k);
        if (frameIndex >= count - 7) {
          times[k].push(performance.now() - start);
          if (k === 2 && result.stepTimes[0].backend === "WebGPU") chosen++;
        }
        results[k] = result;
        if (pinned !== !!result.prevOutputs[id] || pinned !== !!result.previews?.[id])
          throw Error("Wrong history or preview in " + display);
        equal(result.prevInputs[id], imageData, display + " source");
        prior[k] = {
          prevInputs: result.prevInputs,
          prevOutputs: pinned ? { [id]: result.prevOutputs[id].imageData } : {},
        };
        if (force && frameIndex < pictures.length && display === "OVERLAY") {
          const { stage, bytes: fieldBytes } = planChain(req).motion;
          const vectors = await execute(
            [stage],
            imageData,
            width,
            height,
            false,
            false,
            undefined,
            fieldBytes,
          );
          const old = motionFieldTexture({
            width,
            height,
            current: new Uint8ClampedArray(imageData),
            previous: new Uint8ClampedArray(req.prevInputs[id]),
            cellSize: 12,
            searchRadius: 6,
            mode: "LUMA",
          });
          equal(vectors?.frames[0], old && readMotion(old)?.buffer, "Motion field " + frameIndex);
        }
      }
      if (frameIndex === 3) replay = { req: replay, expected: results[0].imageData };
      if (frameIndex === 5)
        equal(
          (await computeChain(replay.req, true))?.imageData,
          replay.expected,
          "Deferred " + display,
        );
      for (const k of [1, 2]) {
        equal(
          results[k].imageData,
          results[0].imageData,
          display + " draw " + frameIndex + " path " + k,
        );
        if (pinned)
          equal(
            results[k].previews[display + k].imageData,
            results[0].previews[display + "0"].imageData,
            "Pinned " + display,
          );
      }
    }
    console.log(
      "bench: Motion Vectors",
      display,
      width,
      "reference / compute / auto median ms",
      times.map(median).join(" / "),
      "WebGPU",
      chosen + "/" + times[2].length,
    );
  }
}
