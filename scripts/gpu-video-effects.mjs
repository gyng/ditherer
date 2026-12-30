// Feed distinct state to the reference and switching chains. Otherwise a
// reference draw could mask a skipped input, double advance or failed trial.
export async function videoEffectChecks(only) {
  const { runWorkerFilterRequest: run } =
    await import("/packages/ditherer-filters/src/workers/filterWorker.ts");
  const { computeChain } = await import("/packages/ditherer-filters/src/gpu/chain.ts");
  const { filterIndex } = await import("/packages/ditherer-filters/src/filters/index.ts");
  const { VIDEO_GLITCH } = await import("/src/components/ChainList/pickerDefaults.ts");
  const { serializeOptions } = await import("/src/utils/serializeOptions.ts");
  const device = await import("/packages/ditherer-filters/src/gpu/device.ts");
  await device.gpuDevice();
  const width = 193,
    height = 127;
  const frames = [0, 1, 2, 3, 4, 4, 5, 6, 7, 1, 2, 0, 1];
  const pictures = frames.map(
    (frame) =>
      Uint8Array.from({ length: width * height * 4 }, (_, j) => {
        const i = j >> 2;
        if (j % 4 === 3) return 255;
        const base = (29 * j + (i >> 5) + (i >> 12)) & 255;
        if (frame === 5) return 0;
        return (base + (i % width < 50 ? 0 : frame * ((i >> 6) % 11))) & 255;
      }).buffer,
  );
  const step = (name, place, options = {}) => ({
    place,
    id: name,
    filterName: name,
    displayName: name,
    options: serializeOptions({ ...filterIndex[name].defaults, ...options }),
  });
  let draws = 0;
  // A threshold tie must not move a whole block. The mean is in byte
  // units. Tiny signed perturbations should agree on either side too.
  for (const blockSize of [4, 16, 32]) {
    for (const shift of [0, 0.0001, -0.0001]) {
      const filters = [step("Motion Pixelate", 29, { blockSize, threshold: 20 })];
      const data = new Uint8Array(pictures[0]);
      const average = Float32Array.from(data, (v, i) =>
        i % 4 === 3 ? v : v < 127 ? v + 20 : v - 20,
      );
      for (let y = 0; y < height; y += blockSize)
        for (let x = 0; x < width; x += blockSize) average[4 * (x + y * width)] += shift;
      const req = {
        width,
        height,
        chain: filters,
        imageData: pictures[0],
        frameIndex: 1,
        mediaTime: 1 / 30,
        playbackTime: 1 / 30,
        isAnimating: true,
        hasVideoInput: true,
        webglAcceleration: true,
        wasmAcceleration: true,
        linearize: false,
        convertGrayscale: false,
        prevInputs: {},
        prevOutputs: {},
        emaMaps: { [filters[0].id]: average.buffer },
        degaussFrame: -2147483648,
      };
      const reference = await run(structuredClone(req));
      const actual = await computeChain(req);
      const expected = new Uint8Array(reference.imageData);
      if (!actual || new Uint8Array(actual.imageData).some((x, i) => Math.abs(x - expected[i]) > 1))
        throw Error("Motion Pixelate selected different blocks at the motion threshold");
      draws++;
    }
  }
  // A motion threshold equal to the exact tile mean can round either way
  // in the reference's sum of thirds. A declined frame must not advance
  // the hold age before the normal renderer gets the same request.
  const dark = Uint8Array.from({ length: 8 * 8 * 4 }, (_, j) => (j % 4 === 3 ? 255 : 0));
  const next = dark.map((v, j) => (j % 4 === 0 ? (j % 8 === 0 ? 2 : 4) : v));
  for (let frameIndex = 0; frameIndex < 5; frameIndex++) {
    const req = (place) => ({
      width: 8,
      height: 8,
      frameIndex,
      imageData: (frameIndex ? next : dark).buffer,
      chain: [
        step("Time Mosaic", place, {
          behavior: "STABILIZER",
          tileSize: 8,
          motionThreshold: 1,
          holdFrames: 2,
        }),
      ],
      isAnimating: true,
      hasVideoInput: true,
      webglAcceleration: true,
      wasmAcceleration: true,
      linearize: false,
      convertGrayscale: false,
      prevInputs: frameIndex ? { "Time Mosaic": (frameIndex === 1 ? dark : next).buffer } : {},
      prevOutputs: {},
      emaMaps: {},
      degaussFrame: -2147483648,
    });
    const reference = await run(req(116));
    const rendered = (await computeChain(req(117))) ?? (await run(req(117)));
    const expected = new Uint8Array(reference.imageData);
    if (new Uint8Array(rendered.imageData).some((v, i) => v !== expected[i]))
      throw Error("Time Mosaic advanced a tile while resolving a threshold tie");
    draws++;
  }
  for (const [name, options] of [
    ["Phosphor Decay", { profile: "LONG_PERSISTENCE" }],
    ["Phosphor Decay", { profile: "LEGACY_FRAME", redDecay: 0, greenDecay: 0.37, blueDecay: 0.1 }],
    ["Ink Drying", {}],
    ["Ink Drying", { style: "BRUSH_INK", inkThreshold: 187, edgeShrink: 0.6 }],
    ["Ink Drying", { style: "MARKER_BLEED", paperWarmth: 0.86, paperBleed: 0.72 }],
    ["Poster Hold", {}],
    ["Poster Hold", { levels: 11, holdThreshold: 28, releaseSpeed: 0.52 }],
    ["Motion Relief", {}],
    ["Motion Relief", { source: "PREVIOUS_FRAME", invert: true, lightAngle: 30 }],
    ["Bayer Sensor", {}],
    ["Bayer Sensor", { cfa: "GBRG", method: "NEAREST", hotPixels: 0.015, sensorNoise: 0.11 }],
    ["Bayer Sensor", { cfa: "GRBG", method: "BILINEAR", colorBleed: 0.4, opticalBlur: 0.38 }],
    ["Bayer Sensor", { cfa: "BGGR", method: "EDGE_AWARE", readNoise: 0.03 }],
    ["Camera Monitor", { mode: "COMBINED", overlayOpacity: 0.75 }],
    ["Camera Monitor", { mode: "FALSE_COLOR" }],
    ["Camera Monitor", { mode: "ZEBRAS", stripeWidth: 8 }],
    ["Camera Monitor", { mode: "FOCUS", focusColor: [25, 87, 153, 255] }],
    ["Camera Monitor", { mode: "CLIPPING" }],
    ["CCD Charge Smear", {}],
    [
      "CCD Charge Smear",
      { direction: "BOTH", threshold: 0.52, strength: 2.4, length: 25, decay: 0.96 },
    ],
    ["CCD Charge Smear", { direction: "UP", length: 1, threshold: 0.64, antiBlooming: 0.3 }],
    ["E-ink", { mode: "GRAYSCALE" }],
    ["E-ink", {}],
    ["E-ink", { mode: "COLOR", pixelGrid: true, ghosting: 0.66 }],
    ["E-ink", { mode: "COLOR", fullRefreshEvery: 6, refreshMode: "FULL" }],
    ["Analog Static", {}],
    [
      "Analog Static",
      {
        color: true,
        verticalHold: 40,
        ghosting: 0.62,
        barIntensity: 0.9,
        barHeight: 7,
        persistence: 0.35,
      },
    ],
    ...[
      { tubeProfile: "CONSUMER_525", strength: 0.42, overscan: 0.04 },
      { tubeProfile: "CONSUMER_625", persistence: 0.38, beamSpread: 2 },
      { tubeProfile: "CUSTOM", interlace: true, bloom: false },
      { tubeProfile: "APERTURE_GRILLE", persistence: 0.85, bloom: false, beamSpread: 1 },
    ].map((o) => [
      "rgbStripe",
      { ...o, palette: { ...filterIndex.rgbStripe.defaults.palette, options: { levels: 256 } } },
    ]),
    ["VHS / NTSC", {}],
    [
      "VHS / NTSC",
      { fieldMode: "BOTH", demodulation: "ONE_LINE_COMB", tapeSpeed: "SP", chromaDelayV: -1 },
    ],
    [
      "VHS / NTSC",
      {
        fieldMode: "LOWER",
        demodulation: "TWO_LINE_COMB",
        filterType: "CONSTANT_K",
        tapeSpeed: "NONE",
        chromaVertBlend: false,
        randomSeed: 13,
      },
    ],
    ["VHS / NTSC", { fieldMode: "UPPER", tapeSpeed: "EP", chromaDelayH: 3, randomSeed: 1392 }],
    ["VHS emulation", {}],
    [
      "VHS emulation",
      { blur: false, tapeNoise: 0.75, dropout: 0.96, ghosting: 0.55, chromaBandwidth: 0 },
    ],
    [
      "VHS emulation",
      { trackingSpread: 1.15, tapeNoise: 0.92, dropout: 1, ghosting: 0.32, chromaBandwidth: 11 },
    ],
    ["Interlace Tear", {}],
    ["Interlace Tear", { tearOffset: 97, fieldShift: 6, tearPosition: 0.26 }],
    ["CRC Stripe Reject", {}],
    ["CRC Stripe Reject", { conceal: "PREV_ROW", jitter: 6, rejectChance: 0.64 }],
    [
      "CRC Stripe Reject",
      { pattern: "TILE", conceal: "NEAREST_VALID", jitter: 7, rejectChance: 0.55 },
    ],
    ["Glitch", VIDEO_GLITCH],
    ["Glitch", { ...VIDEO_GLITCH, newDamage: "cumulative", rate: 20, patterns: 4, area: "BURST" }],
    ["Glitch Blocks", {}],
    [
      "Glitch Blocks",
      { blockCount: 30, maxBlockSize: 90, corruption: 0.91, newDamage: "rate", rate: 7 },
    ],
    ["Glitch Blocks", { blockCount: 1, maxBlockSize: 180, newDamage: "redraw" }],
    ["Pixel Scatter", {}],
    ["Pixel Scatter", { spread: 3, density: 0.4, threshold: 87 }],
    ["Pixel Scatter", { spread: 50, density: 1, threshold: 0 }],
    ["Pixel Scatter", { spread: 29, density: 0.05, threshold: 199 }],
    ...(device.fallbackAdapter
      ? []
      : [
          ["Falling Sand", {}],
          ["Falling Sand", { threshold: 78.25, direction: "up", steps: 8 }],
          ["Falling Sand", { threshold: 159.5, direction: "down", steps: 12 }],
          ["Stable Fluids", {}],
          ["Stable Fluids", { mode: "FIELD", pressureIterations: 19, steps: 1, dt: 0.7 }],
          ["Stable Fluids", { mode: "SMOKE", pressureIterations: 0, steps: 5 }],
          ["Reaction-Diffusion", {}],
          ["Reaction-Diffusion", { preset: "LABYRINTH", mode: "DIVERGE", steps: 20 }],
          ["Reaction-Diffusion", { preset: "STRIPES", mode: "B", steps: 31, reseed: 3 }],
          ["Wake Turbulence", {}],
          ["Wake Turbulence", { intensity: 20, turbulence: 5, settleSpeed: 0.02 }],
        ]),
    ["Beat Slicer", { bpm: 240 }],
    ["Beat Slicer", { bpm: 230, divisions: 8, pattern: "shuffle" }],
    ["Beat Slicer", { bpm: 240, divisions: 3, pattern: "reverse" }],
    ["Chronophotography", {}],
    ["Chronophotography", { interval: 1, exposures: 3, blendMode: "DARKEN", isolateSubject: true }],
    ["Chronophotography", { interval: 1, exposures: 2, blendMode: "AVERAGE", fadeMode: "TAIL" }],
    [
      "Chronophotography",
      { interval: 3, exposures: 2, blendMode: "AVERAGE", fadeMode: "HEAD", isolateSubject: true },
    ],
    ["Cellular Automata", {}],
    [
      "Cellular Automata",
      { rule: "HIGHLIFE", steps: 2, cellSize: 1, threshold: 121, freshInjectionEvery: 3 },
    ],
    [
      "Cellular Automata",
      { rule: "SEEDS", steps: 1, cellSize: 9, threshold: 163, freshInjectionEvery: 2 },
    ],
    ["Keyframe Smear", {}],
    ["Keyframe Smear", { keyframeInterval: 3, smear: 1 }],
    ["Keyframe Smear", { keyframeInterval: 2, smear: 0.25 }],
    ["Time Median", {}],
    ["Time Median", { windowSize: 3 }],
    ["Time Median", { windowSize: 9 }],
    ["POV Bands", {}],
    ["POV Bands", { bands: 5, framesPerBand: 1 }],
    ["Time Mosaic", {}],
    ["Time Mosaic", { behavior: "STABILIZER" }],
    ["Time Mosaic", { behavior: "STABILIZER", tileSize: 8, holdFrames: 2, motionThreshold: 132 }],
    ["Time Mosaic", { behavior: "STABILIZER", tileSize: 64, holdFrames: 4, motionThreshold: 0 }],
    ["Time Mosaic", { behavior: "STABILIZER", tileSize: 16, holdFrames: 1, motionThreshold: 255 }],
    ["Time Mosaic", { pattern: "RADIAL", maxDelay: 3 }],
    ["Time Mosaic", { pattern: "GRADIENT", maxDelay: 7, tileSize: 8 }],
    ["Time Mosaic", { pattern: "CHECKERBOARD", maxDelay: 5 }],
    ["Time-warp Displacement", {}],
    ["Time-warp Displacement", { source: "X", direction: "BRIGHT_OLDEST", depth: 6 }],
    ["Time-warp Displacement", { source: "Y", depth: 5 }],
    ["Slit Scan", {}],
    ["Slit Scan", { direction: "VERTICAL", scanLine: "RIGHT", depth: 5 }],
    ["Slit Scan", { reverse: true, scanLine: "LEFT", depth: 2 }],
    ["Pixel Drift", {}],
    ["Pixel Drift", { direction: "UP", threshold: 192, strength: 28 }],
    ["Pixel Drift", { direction: "LEFT", threshold: 33, strength: 5 }],
    ["Pixel Drift", { direction: "RIGHT", threshold: 215, strength: 12 }],
    ["Jitter", {}],
    ["Jitter", { jitterX: 18, jitterY: 12, jitterXSpread: 0.83, jitterYSpread: 0.94 }],
    ["Datamosh", {}],
    [
      "Datamosh",
      { blockSize: 7, displacement: 5, keyframeInterval: 5, corruptChance: 0.4, channelShift: 3 },
    ],
    ["Datamosh", { displacement: 12, keyframeInterval: 3, corruptChance: 0.8, channelShift: 7 }],
    [
      "Datamosh",
      {
        displacement: 0,
        motionThreshold: 100,
        keyframeInterval: 0,
        corruptChance: 0,
        channelShift: 0,
      },
    ],
    ["Bitplane Dropout", { mode: "FLIP", burstChance: 0.8, perChannel: true }],
    ["Bitplane Dropout", { mode: "DROP", burstChance: 1, targetBits: 173 }],
    ["Bitplane Dropout", { mode: "FREEZE", burstChance: 0.5, targetBits: 213 }],
    ["Flicker", {}],
    ["Flicker", { mode: "STROBE", amount: 0.5, flash: 1.8 }],
    ["Flicker", { mode: "HOLD_FLASH", amount: 0.35 }],
    ["ABA Bounce", {}],
    ["ABA Rebound", { cadenceDrift: 0, threshold: 15 }],
    ["ABA Ghost", { flash: 0.8 }],
    ["Video Feedback", {}],
    ["Video Feedback", { rotation: -8, mix: 0.86, offsetX: 0.19, offsetY: -0.1, colorShift: 29 }],
    ["Freeze Frame Glitch", { freezeChance: 0.5, channelIndependent: true, blockSize: 16 }],
    ["Freeze Frame Glitch", { freezeChance: 0.5, channelIndependent: false, blockSize: 12 }],
    ["Motion Analysis", {}],
    ["Motion Analysis", { source: "PREVIOUS_FRAME", renderMode: "SOURCE" }],
    ["Motion Analysis", { renderMode: "HEATMAP", colorMap: "INFERNO" }],
    ["Motion Analysis", { renderMode: "HEATMAP", colorMap: "VIRIDIS" }],
    ["Motion Analysis", { renderMode: "HEATMAP", colorMap: "HOT" }],
    ["Motion Analysis", { renderMode: "DIFFERENCE", backgroundColor: [255, 153, 84] }],
    ["Two-Color Cinema", {}],
    ["Two-Color Cinema", { color: 0.5, flicker: 1 }],
    ["Event Camera", {}],
    ["Event Camera", { colors: "DARK", noise: 1, shake: 0, threshold: 0.1 }],
    ["Storage Tube", {}],
    ["Storage Tube", { hold: 4, line: 2, spacing: 7 }],
    ["Rolling Shutter", {}],
    [
      "Rolling Shutter",
      { axis: "COLUMNS", direction: "REVERSE", exposureBlend: 0.9, skew: -64, wobble: 17 },
    ],
    ["Echo Combiner", { baseline: "BLACK", gain: 4 }],
    ["Palette Index Drift", {}],
    ["Palette Index Drift", { paletteSize: 96, driftMode: "SWAP", driftRate: 1, lockLuma: false }],
    [
      "Palette Index Drift",
      { paletteSize: 12, driftMode: "BANK_SHIFT", driftRate: 1, ditherBeforeIndex: false },
    ],
    ["Matrix Rain", {}],
    [
      "Matrix Rain",
      { motionMode: "GATE", characterFlip: 0.5, characterSizeVariation: 0.5, classicGreen: false },
    ],
    ["Matrix Rain", { columnWidth: 7, density: 3, columnOverlap: 0.7, motionDropStrength: 1.6 }],
    ["Motion Pixelate", {}],
    ["Motion Pixelate", { invert: true, blockSize: 8 }],
    ["After-Image", {}],
    ["Color Cycle", { motionMultiplier: 14, saturationBoost: 0.8 }],
    ["Stop Motion", { holdFrames: 3 }],
    ["Scene Separation", { mode: "BACKGROUND" }],
    ["Scene Separation", { mode: "FREEZE_STILL", frozenFrame: "FIRST", feather: 10 }],
    ["Scene Separation", { mode: "FOREGROUND", background: "SOLID", bgColor: [53, 120, 56, 255] }],
    ["Scene Separation", { mode: "FOREGROUND", background: "TRANSPARENT" }],
    ["Scan Line Shift", {}],
    [
      "Scan Line Shift",
      { wrap: false, colorShift: true, maxShift: 198, blockHeight: 1, chance: 0.89 },
    ],
    ["Scan Line Shift", { wrap: true, colorShift: false, maxShift: 81, blockHeight: 5, chance: 1 }],
  ]) {
    if (only && !only.includes(name)) continue;
    const state = [{}, {}];
    for (const [j, frameIndex] of frames.entries()) {
      const outputs = [];
      for (let side = 0; side < 2; side++) {
        // Both Glitch filters incorporate their slot in the random seed.
        const entry = step(
          name,
          name === "Glitch Blocks" || name === "Glitch" ? 101 : 101 + side,
          options,
        );
        if (name === "Beat Slicer" && options.pattern === "reverse")
          entry.options._beats = frameIndex / 3;
        const req = {
          width,
          height,
          imageData: pictures[j],
          chain:
            name === "Palette Index Drift" ||
            name === "Cellular Automata" ||
            name === "Stable Fluids" ||
            name === "Reaction-Diffusion"
              ? [entry]
              : [step("Flip", 94 + side), entry],
          frameIndex,
          mediaTime: frameIndex / 30,
          playbackTime: frameIndex / (name === "Beat Slicer" ? 9 : 30),
          isAnimating: j !== 5,
          stepOutputs: j % 3 === 1,
          hasVideoInput: true,
          webglAcceleration: true,
          wasmAcceleration: true,
          linearize: !(j % 2),
          convertGrayscale: false,
          prevInputs: {},
          prevOutputs: {},
          emaMaps: {},
          degaussFrame: -2147483648,
          ...state[side],
        };
        if (side && j === 4)
          await computeChain({ ...req, imageData: pictures[7], frameIndex: 0 }, true);
        const replay = side && j === 6 ? structuredClone(req) : undefined;
        const result = side && j % 4 !== 2 ? await computeChain(req) : await run(req);
        if (!result) throw Error(name + " unsupported at draw " + j);
        for (const key of ["prevInputs", "prevOutputs", "emaMaps"]) {
          const expected = Object.keys(outputs[0]?.[key] ?? {}).sort();
          if (side && expected.join() !== Object.keys(result[key]).sort().join())
            throw Error(name + " " + key + " history keys changed");
        }
        if (replay) {
          const trial = await computeChain(replay, true);
          const expected = new Uint8Array(result.imageData);
          if (
            !trial ||
            new Uint8Array(trial.imageData).some(
              (v, i) => Math.abs(v - expected[i]) > (i % 4 === 3 ? 0 : 1),
            )
          )
            throw Error(name + " could not replay the reference at " + j);
        }
        outputs.push(result);
        state[side] = {
          prevInputs: result.prevInputs,
          emaMaps: result.emaMaps,
          prevOutputs: Object.fromEntries(
            Object.entries(result.prevOutputs).map(([k, v]) => [k, v.imageData]),
          ),
        };
      }
      const assert = (a, b, kind, limit) => {
        let max = 0,
          alpha = 0;
        if (a.length !== b.length) throw Error(name + " " + kind + " size changed");
        for (let i = 0; i < a.length; i++) {
          const d = Math.abs(a[i] - b[i]);
          if (i % 4 === 3) alpha = Math.max(alpha, d);
          max = Math.max(max, d);
        }
        if (max > limit || alpha)
          throw Error(
            name +
              " " +
              JSON.stringify(options) +
              " " +
              kind +
              " mismatch at draw " +
              j +
              ", max " +
              max +
              ", alpha " +
              alpha,
          );
      };
      const [ref, actual] = outputs;
      // Each side builds on its own history. From a shared one every draw of Video Feedback agrees
      // to one level, but turning the hue of a pixel that is already one off can carry it to two.
      const drift = name === "Video Feedback" ? 2 : 1;
      assert(new Uint8Array(ref.imageData), new Uint8Array(actual.imageData), "output", drift);
      for (const [id, buffer] of Object.entries(ref.emaMaps))
        assert(new Float32Array(buffer), new Float32Array(actual.emaMaps[id]), "EMA", 0);
      for (const [id, buffer] of Object.entries(ref.prevInputs))
        assert(new Uint8Array(buffer), new Uint8Array(actual.prevInputs[id]), "input", 0);
      draws++;
    }
  }
  console.log(
    "bench: video effects across",
    draws,
    "draws, including pauses, cuts and rejected trials",
  );
}
