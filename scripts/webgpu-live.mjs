// Exercise the real Live renderer, including its private warmup, worker
// traffic, audience canvas, concurrent preview and transition renderer.
export async function liveChecks() {
  const { liveRenderer, stagePreviewHistory } = await import("/src/utils/renderPreview.ts");
  const { webGPUAcceleration } = await import("/src/ui/editorSettings.ts");
  const { TransitionRenderer } = await import("/src/live/transitions.ts");
  const { filterIndex } = await import("/packages/ditherer-filters/src/filters/index.ts");
  await import("/packages/ditherer-filters/src/gpu/route.ts");
  const width = 1280,
    height = 720;
  function context() {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    return canvas.getContext("2d", { willReadFrequently: true });
  }
  const source = context(),
    audience = context();
  const pictures = [0, 1].map((n) => {
    const image = source.createImageData(width, height);
    for (let i = 0; i < image.data.length; i++)
      image.data[i] = i % 4 === 3 ? 255 : (i * 41 + (i >>> 10) * 17 + n * 61) & 255;
    return image;
  });
  const chain = (names) =>
    names.map((name) => ({ name, filter: filterIndex[name], options: filterIndex[name].defaults }));
  const steps = chain(["Vignette", "Sharpen", "Pixelate"]);
  const history = new Map();
  const frame = (i) => ({
    input: source.canvas,
    steps,
    history,
    frameIndex: i,
    isAnimating: true,
    hasVideoInput: true,
    mediaTime: i / 60,
    playbackTime: i / 60,
  });
  const read = (canvas) => canvas.getContext("2d").getImageData(0, 0, width, height).data;
  const summary = (values) =>
    [values.slice().sort((a, b) => a - b)[values.length >> 1], Math.max(...values)]
      .map((n) => n.toFixed(1))
      .join("/");
  const reference = [],
    baseline = [],
    automatic = [],
    bitmaps = [],
    pixels = [];
  const setting = webGPUAcceleration.read();
  const draw = CanvasRenderingContext2D.prototype.drawImage;
  let images = 0;
  CanvasRenderingContext2D.prototype.drawImage = function (image, ...args) {
    if (image instanceof ImageBitmap) images++;
    return draw.call(this, image, ...args);
  };
  const live = liveRenderer();
  const preview = liveRenderer(true);
  const transition = new TransitionRenderer();
  try {
    let mode, last;
    for (let i = -10; i < 60; i++) {
      if (i === -10 || i === 0) webGPUAcceleration.set(i === 0);
      await new Promise((resolve) => requestAnimationFrame(resolve));
      source.putImageData(pictures[i & 1], 0, 0);
      const before = images;
      const start = performance.now();
      const result = await live.draw(frame(i + 10));
      audience.drawImage(result.canvas, 0, 0);
      const ms = performance.now() - start;
      const image = images !== before;
      const backend = result.steps[0]?.backend;
      const next = backend + (image ? " bitmap" : " pixels");
      if (i >= 0) {
        automatic.push(ms);
        if (backend === "WebGPU") (image ? bitmaps : pixels).push(ms);
      } else if (i >= -8) baseline.push(ms);
      if (i === -2 || i === -1) reference[i & 1] = read(result.canvas);
      if (i >= 0 && (next !== mode || i >= 58)) {
        const expected = reference[i & 1];
        if (read(result.canvas).some((v, j) => Math.abs(v - expected[j]) > 1))
          throw Error("Live changed pixels at " + i);
      }
      mode = next;
      last = result.canvas;
    }
    console.log(
      "bench: Live",
      width,
      "median/peak ms reference",
      summary(baseline),
      "automatic last 8",
      summary(automatic.slice(-8)),
      "GPU pixels",
      pixels.length ? summary(pixels) : "none",
      "bitmaps",
      images,
      images ? summary(bitmaps) : "none",
      "final",
      mode,
    );
    // A transparent title must never return with an opaque background.
    source.clearRect(0, 0, width, height);
    const clear = await live.draw(frame(70));
    if (read(clear.canvas).some((v, i) => i % 4 === 3 && v !== 0))
      throw Error("Live lost transparency");
    source.putImageData(pictures[0], 0, 0);
    const privateFrame = {
      ...frame(0),
      history: new Map(),
      isAnimating: false,
      hasVideoInput: false,
    };
    const standby = await preview.draw(privateFrame);
    if (read(standby.canvas).some((v, j) => Math.abs(v - reference[0][j]) > 1))
      throw Error("Preview mismatch");
    const mixed = await transition.render(last, standby.canvas, 0.5, { type: "fade" });
    const a = read(last),
      b = read(standby.canvas);
    if (read(mixed).some((v, i) => Math.abs(v - (a[i] + b[i]) / 2) > 1))
      throw Error("Live fade lost a deck");
    // Exercise independent workers at the same cadence under pressure.
    const pressure = [];
    const ema = new Map();
    const trail = chain(["After-Image"]);
    let expected;
    const before = images;
    for (let i = 0; i < 20; i++) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      source.putImageData(pictures[i & 1], 0, 0);
      const value = pictures[i & 1].data[0];
      expected = Math.fround(i ? 0.9 * expected + 0.1 * value : value);
      const prior = ema.get(0)?.ema;
      const start = performance.now();
      const [main, other] = await Promise.all([
        live.draw({ ...frame(i), history: ema, steps: trail }),
        preview.draw({ ...privateFrame, frameIndex: i }),
      ]);
      pressure.push(performance.now() - start);
      if (ema.get(0)?.ema?.[0] !== expected || (prior && !prior.byteLength))
        throw Error("Live lost EMA at " + i);
      if (
        main.steps.length !== 1 ||
        read(other.canvas).some((v, j) => Math.abs(v - reference[i & 1][j]) > 1)
      )
        throw Error("Live preview crossed workers at " + i);
    }
    if (images !== before) throw Error("EMA or still preview used a bitmap");
    console.log(
      "bench: Live EMA + concurrent preview median/peak ms",
      summary(pressure.slice(2)),
      "opacity, fade and history verified",
    );

    // Send a flash through a half-strength afterglow. Only the audience
    // picture is dimmer. Later frames must decay from the same full glow.
    const [decay] = chain(["Phosphor Decay"]);
    decay.options = { ...decay.options, profile: "LEGACY_FRAME" };
    const feedback = { ...decay, id: "trail", mix: { strength: 0.5 } };
    let shown = new Map();
    const unmixed = new Map();
    for (let i = 0; i < 4; i++) {
      source.fillStyle = i ? "black" : "white";
      source.fillRect(0, 0, width, height);
      const pending = stagePreviewHistory(shown);
      const [half, full] = await Promise.all([
        live.draw({ ...frame(i), history: pending, steps: [feedback] }),
        preview.draw({ ...frame(i), history: unmixed, steps: [decay] }),
      ]);
      const glow = read(full.canvas)[0];
      if (glow < 150 || pending.get(feedback.id)?.output?.[0] !== glow)
        throw Error("Live lost the original afterglow at " + i);
      if (i && Math.abs(read(half.canvas)[0] - glow / 2) > 1)
        throw Error("Live applied strength twice at " + i);
      shown = pending;
    }
    console.log("bench: Live feedback at half strength matches unmixed history");
  } finally {
    live.dispose();
    preview.dispose();
    transition.dispose();
    CanvasRenderingContext2D.prototype.drawImage = draw;
    webGPUAcceleration.set(setting);
  }
}
