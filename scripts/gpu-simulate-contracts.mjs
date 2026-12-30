// Known signals with expected intensities, independent of renderer choice.
export async function simulateContracts() {
  const { filterIndex } = await import("/packages/ditherer-filters/src/filters/index.ts");
  const { computeChain } = await import("/packages/ditherer-filters/src/gpu/chain.ts");
  const { runWorkerFilterRequest } =
    await import("/packages/ditherer-filters/src/workers/filterWorker.ts");
  const { serializeOptions } = await import("/src/utils/serializeOptions.ts");
  const { createPalette } = await import("/packages/ditherer-filters/src/palettes/user.ts");
  const { getExistingGLCtx } = await import("/packages/ditherer-filters/src/gl/index.ts");
  const width = 18,
    height = 16;
  const image = (pixel) =>
    Uint8ClampedArray.from({ length: width * height * 4 }, (_, i) => pixel(i >> 2)[i % 4]);
  const flat = (tone) => image(() => [tone, tone, tone, 255]);
  function request(filterName, options, pixels, frameIndex = 0, id = "a", place = 0) {
    return {
      chain: [
        {
          id,
          place,
          filterName,
          displayName: filterName,
          options: serializeOptions({ ...filterIndex[filterName].defaults, ...options }),
        },
      ],
      width,
      height,
      imageData: pixels.buffer,
      linearize: false,
      frameIndex,
      isAnimating: true,
      hasVideoInput: true,
      stepOutputs: false,
      prevInputs: {},
      prevOutputs: {},
      emaMaps: {},
      webglAcceleration: true,
      wasmAcceleration: false,
      degaussFrame: -2147483648,
    };
  }
  const errors = [];
  let count = 0;
  function expect(result, expected, label, tolerance = 1) {
    if (!result?.imageData) throw Error("Declined " + label);
    const pixels = new Uint8ClampedArray(result.imageData);
    if (pixels.length !== expected.length) throw Error("Unexpected size " + label);
    const index = expected.findIndex((v, i) => Math.abs(pixels[i] - v) > tolerance);
    if (index !== -1)
      errors.push(
        label + " byte " + index + " expected " + expected[index] + " got " + pixels[index],
      );
    count++;
  }
  async function both(q, expected, label, tolerance) {
    expect(await runWorkerFilterRequest(q), expected, "GL " + label, tolerance);
    expect(await computeChain(q), expected, "WebGPU " + label, tolerance);
  }
  // Shutter uses a GL texture array. Turning WebGPU on and off must leave
  // each entry with its own window of distinct frames in linear light.
  for (const [id, place, frame, input, expected, windowSize = 3] of [
    ["a", 0, 0, 0, 0],
    ["b", 1, 0, 255, 255],
    ["a", 0, 1, 0, 0],
    ["b", 1, 1, 255, 255],
    ["c", 2, 0, 0, 0],
    ["c", 2, 1, 255, 188],
    ["c", 2, 1, 255, 188],
    ["c", 2, 1, 0, 0],
    ["c", 2, 1, 255, 188],
    ["c", 2, 2, 0, 156],
    ["c", 2, 3, 255, 213],
    ["c", 2, 4, 0, 0, 2],
    ["d", 3, 0, 0, 0],
    ["d", 3, 12, 255, 188],
    ["d", 3, 9, 0, 0],
    ["e", 3, 10, 255, 255],
  ]) {
    const q = request(
      "Long Exposure",
      { mode: "SHUTTER", windowSize },
      flat(input),
      frame,
      id,
      place,
    );
    if (await computeChain(q)) throw Error("Shutter should fall back to WebGL");
    const result = await runWorkerFilterRequest({ ...q, webgpu: count % 2 === 0 });
    expect(result, flat(expected), "Shutter " + id + " frame " + frame);
  }
  // A completed change of mode ends only that entry's exposure. A renderer
  // trial is speculative and must not disturb either shutter.
  const exposure = (place, mode, frame, tone = 0) =>
    request("Long Exposure", { mode, windowSize: 2 }, flat(tone), frame, "light" + place, place);
  for (const [place, render] of [
    [4, runWorkerFilterRequest],
    [6, computeChain],
  ]) {
    for (const slot of [place, place + 1])
      await runWorkerFilterRequest(exposure(slot, "SHUTTER", 1, 255));
    expect(await render(exposure(place, "BLEND", 2)), flat(0), "Blend " + place);
    expect(await computeChain(exposure(place + 1, "BLEND", 2), true), flat(0), "Trial " + place);
    for (const slot of [place, place + 1])
      expect(
        await runWorkerFilterRequest(exposure(slot, "SHUTTER", 3)),
        flat(slot === place ? 0 : 188),
        "Shutter after mode switch " + slot,
      );
  }
  // Keep non-gray colors at the exact brightness cutoff. The sum of the
  // three channel codes is 600, then 599, then 601, for the same hues.
  const ties = image((i) => {
    const r = 146 + (i % 110);
    return [r, 200, 400 - r + (i < 110 ? 0 : i < 220 ? -1 : 1), 255];
  });
  for (const mode of ["MAX", "ADDITIVE"]) {
    const q = request("Long Exposure", { mode, brightnessThreshold: 200 }, ties, 1);
    q.prevOutputs.a = flat(0).buffer;
    const expected = ties.map((value, i) => {
      if (i % 4 === 3) return 255;
      if (i >= 110 * 4 && i < 220 * 4) return 0;
      if (mode === "MAX") return value;
      // All channels are above both sRGB transfer-function knees.
      return 255 * ((value / 255 + 0.055) * 0.3 ** (1 / 2.4) - 0.055);
    });
    await both(q, expected, "exposure threshold " + mode);
  }
  // At a span of two pixels a second-neighbor tap crosses both edges.
  // Reflection must still land at a photosite of the right color.
  const field = image(() => [200, 33, 47, 255]);
  for (const [w, h] of [
    [2, height],
    [width, 2],
  ]) {
    const pixels = field.slice(0, 4 * w * h);
    const q = request(
      "Bayer Sensor",
      { sensorNoise: 0, readNoise: 0, hotPixels: 0, colorBleed: 0, opticalBlur: 0 },
      pixels,
    );
    await both({ ...q, width: w, height: h }, pixels, "Bayer " + w + "x" + h);
  }
  // At 100 Hz one frame is 10 ms. Decay to 10% of white in that time
  // gives sRGB code 89. Charge halving per row gives 188, 137 and 99.
  const decay = request(
    "Phosphor Decay",
    { profile: "CUSTOM_T10", refreshRate: 100, redT10Ms: 10, greenT10Ms: 10, blueT10Ms: 10 },
    flat(0),
    1,
  );
  decay.prevOutputs.a = flat(255).buffer;
  await both(decay, flat(89), "phosphor decay to 10%");
  const impulse = (trail) =>
    image((i) => {
      const level = i % width === 6 ? (trail[Math.floor(i / width) - 4] ?? 0) : 0;
      return [level, level, level, 255];
    });
  const smear = request(
    "CCD Charge Smear",
    {
      kind: "BLOOMING",
      direction: "DOWN",
      threshold: 0.5,
      antiBlooming: 0,
      length: 3,
      strength: 1,
      decay: 0.5,
    },
    impulse([255]),
  );
  await both(smear, impulse([255, 188, 137, 99]), "CCD column charge");
  const gradient = image((i) => [(i % width) * 15, Math.floor(i / width) * 17, i % 256, 255]);
  const ink = [17, 109, 201, 255];
  for (const [name, opts] of [
    ["Projection film", { scratchAmount: 1, dustAmount: 1, bloom: 1 }],
    ["Projection film", { scratchAmount: 1, bloom: 0 }],
    ["Ultrasound", { markers: true }],
  ]) {
    const two = { ...filterIndex[name].defaults.palette, options: { levels: 2 } };
    for (const palette of [two, createPalette([ink])]) {
      const q = request(name, { ...opts, palette }, gradient);
      for (const webglAcceleration of [true, false]) {
        const result = await runWorkerFilterRequest({ ...q, webglAcceleration });
        const label =
          name + JSON.stringify(opts) + (webglAcceleration ? " GL " : " JS ") + palette.name;
        if (palette === two) {
          const pixels = new Uint8ClampedArray(result.imageData);
          if (
            !pixels.length ||
            pixels.some((v, i) => (i % 4 === 3 ? v !== 255 : v !== 0 && v !== 255))
          )
            errors.push(label + " contains an intermediate color");
          count++;
        } else
          expect(
            result,
            image(() => ink),
            label,
            0,
          );
      }
    }
  }
  // A scalar shape setting and a depth sampler share the name u_shape.
  // Exercise both, including the transition back to brightness-only.
  const gl = getExistingGLCtx().gl;
  gl.getError();
  for (const [name, key, a, b] of [
    ["Perforated Metal", "shape", "ROUND", "SLOT"],
    ["Speed Lines", "shape", "SIDE", "DOWN"],
    ["Rolling Fog", "surface", "BRIGHTNESS", "SHAPE"],
  ]) {
    async function draw(value) {
      const q = request(name, { [key]: value }, gradient);
      const frame = await runWorkerFilterRequest(q);
      const error = gl.getError();
      if (error !== gl.NO_ERROR) errors.push(name + " " + value + " GL error " + error);
      return frame;
    }
    const first = new Uint8ClampedArray((await draw(a)).imageData);
    const alternate = new Uint8ClampedArray((await draw(b)).imageData);
    if (
      (key === "shape" || gl.getExtension("EXT_color_buffer_float")) &&
      first.every((v, i) => v === alternate[i])
    )
      errors.push(name + " ignored " + b);
    expect(await draw(a), first, name + " repeat", 0);
  }
  if (errors.length) throw Error("Simulate contracts: " + errors.join(", "));
  console.log("bench: Simulate signal checks passed", count);
}
