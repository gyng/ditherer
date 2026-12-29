import { paletteChecks } from "./gpu-palette-cases.mjs";
import { transitionChecks } from "./webgpu-transitions.mjs";
import { lookChecks } from "./webgpu-looks.mjs";
import { videoChecks } from "./webgpu-video-checks.mjs";
import { playbackChecks } from "./webgpu-playback.mjs";
import { chromium } from "playwright";
import { createServer } from "vite";
const server = await createServer({
  cacheDir: "node_modules/.cache/vite-webgpu-bench",
  server: { port: 4327, host: "127.0.0.1", strictPort: true, hmr: false },
  logLevel: "error",
});
await server.listen();
const fallback = process.env.WEBGPU_FALLBACK === "1";
const software = process.env.WEBGPU_SOFTWARE === "1";
const angle = process.env.PLAYWRIGHT_ANGLE ?? (process.platform === "darwin" ? "metal" : "gl");
let browser;
try {
  browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    args:
      software || fallback
        ? [
            "--use-angle=swiftshader",
            "--enable-unsafe-swiftshader",
            ...(fallback ? ["--disable-webgpu"] : ["--enable-unsafe-webgpu"]),
          ]
        : ["--use-angle=" + angle],
  });
  const page = await browser.newPage();
  await page.route("**/bench.html", (route) =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html>" }),
  );
  await page.goto("http://127.0.0.1:4327/bench.html");
  page.on("console", (msg) => {
    if (msg.text().startsWith("bench:")) console.log(msg.text());
  });
  const adapter = await page.evaluate(async () => {
    const gpu = await navigator.gpu?.requestAdapter();
    return gpu
      ? {
          vendor: gpu.info.vendor,
          architecture: gpu.info.architecture,
          fallback: gpu.info.isFallbackAdapter,
        }
      : null;
  });
  if (fallback && adapter) throw Error("This Chromium configuration still has a WebGPU adapter.");
  if (!fallback && !adapter)
    throw Error(
      "No WebGPU adapter. Use WEBGPU_FALLBACK=1 to test the fallback or select an ANGLE backend with PLAYWRIGHT_ANGLE.",
    );
  console.log("bench: adapter", adapter ?? "unavailable");
  if (process.env.WEBGPU_PLAYBACK) await page.evaluate(playbackChecks);
  else if (fallback) await page.evaluate(videoChecks, null);
  else if (process.env.WEBGPU_TRANSITIONS) await page.evaluate(transitionChecks);
  else if (process.env.WEBGPU_LOOKS) await page.evaluate(lookChecks, !!process.env.WEBGPU_HD);
  else if (process.env.WEBGPU_VIDEO_ONLY) await page.evaluate(videoChecks, adapter);
  else {
    await page.evaluate(videoChecks, adapter);
    await page.evaluate(paletteChecks);
    await page.evaluate(async () => {
      const { runWorkerFilterRequest: run } =
        await import("/packages/ditherer-filters/src/workers/filterWorker.ts");
      const { getGLCtx } = await import("/packages/ditherer-filters/src/gl/index.ts");
      const { gl } = getGLCtx();
      console.log(
        "bench:",
        gl.getParameter(gl.getExtension("WEBGL_debug_renderer_info").UNMASKED_RENDERER_WEBGL),
      );
      const { filterIndex } = await import("/packages/ditherer-filters/src/filters/index.ts");
      const { computeChain } = await import("/packages/ditherer-filters/src/gpu/chain.ts");
      const width = 96,
        height = 72;
      const imageData = Uint8Array.from({ length: width * height * 4 }, (_, i) =>
        i % 4 === 3 ? 255 : (Math.imul(i + 1, 2654435761) >>> 11) & 255,
      ).buffer;
      const request = {
        width,
        height,
        imageData,
        frameIndex: 2,
        isAnimating: true,
        linearize: true,
        webglAcceleration: true,
        stepOutputs: true,
        shareFinalOutput: true,
        prevInputs: {},
        prevOutputs: {},
        emaMaps: {},
      };
      let errors = 0;
      const step = (name, id = 0, options = {}) => ({
        filterName: name,
        id: String(id),
        displayName: name,
        options: { ...filterIndex[name].defaults, ...options },
      });
      async function compare(req, tag, limit = 1) {
        try {
          const result = await computeChain(req);
          if (!result) throw Error("ineligible");
          const ref = await run({ ...req, webgpu: false });
          const end = req.chain.at(-1).id;
          if (
            req.shareFinalOutput &&
            [result, ref].some((r) => r.prevOutputs[end].imageData !== r.imageData)
          )
            throw Error("duplicate final step " + end);
          for (const { id } of req.chain) {
            const a = new Uint8Array(result.prevOutputs[id].imageData),
              b = new Uint8Array(ref.prevOutputs[id].imageData);
            let max = 0,
              sum = 0;
            for (let i = 0; i < a.length; i++) {
              const d = Math.abs(a[i] - b[i]);
              max = Math.max(max, d);
              sum += d;
            }
            if (max > limit || sum / a.length > 0.2)
              throw Error("step " + id + " max " + max + " avg " + sum / a.length);
            if (max) console.log("bench:", tag, "max", max, "mean", sum / a.length);
          }
        } catch (e) {
          errors++;
          console.log("bench: FAIL", tag, String(e).slice(0, 400));
        }
      }
      const { supported } = await import("/packages/ditherer-filters/src/gpu/registry.ts");
      const names = [...supported];
      const extraCases = await Promise.all([
        import("/scripts/gpu-color-effects.mjs"),
        import("/scripts/gpu-display-effects.mjs"),
        import("/scripts/gpu-warp-effects.mjs"),
        import("/scripts/gpu-neighborhood-effects.mjs"),
      ]);
      for (const { default: cases } of extraCases) {
        for (const [name, options] of cases)
          for (const linearize of [false, true]) {
            const req = { ...request, chain: [step(name, 0, options)], linearize };
            await compare(req, name + " " + linearize + " " + JSON.stringify(options));
          }
      }
      for (const name of names)
        for (const linearize of [false, true]) {
          // Nonzero suppression walks the existing GL sub-pixel trajectory.
          const options = name === "Anime Ink Lines" ? { textureSuppression: 0 } : {};
          const req = { ...request, chain: [step(name, 0, options)], linearize };
          await compare(req, name + " " + linearize);
          if (["Temporal Edge", "Long Exposure"].includes(name)) {
            const prev = Uint8Array.from(new Uint8Array(imageData), (v, i) =>
              i % 4 === 3 ? 255 : 255 - v,
            ).buffer;
            await compare(
              { ...req, prevInputs: { 0: prev }, prevOutputs: { 0: prev } },
              name + " history",
            );
          }
        }
      // A one-tap shift in a thumbnail of high-contrast art can keep the
      // entire chain off WebGPU even when the full-size results agree.
      for (const [width, height, previewSize] of [
        [640, 360, 96],
        [1280, 720, 96],
        [1920, 1080, 1024],
        [1080, 1920, 1024],
        [641, 359, 200],
      ]) {
        const pixels = new Uint8Array(width * height * 4);
        for (let y = 0, i = 0; y < height; y++)
          for (let x = 0; x < width; x++) {
            pixels[i++] = (x & 1) * 255;
            pixels[i++] = (y & 1) * 255;
            pixels[i++] = ((x + y) & 1) * 255;
            pixels[i++] = 255;
          }
        const req = {
          ...request,
          width,
          height,
          imageData: pixels.buffer,
          chain: [{ ...step("Invert"), previewSize }],
          stepOutputs: false,
        };
        const ref = (await run({ ...req, webgpu: false })).previews[0];
        const result = (await computeChain(req)).previews[0];
        const a = new Uint8Array(ref.imageData);
        const b = new Uint8Array(result.imageData);
        let max = 0,
          sum = 0;
        for (let i = 0; i < a.length; i++) {
          const diff = Math.abs(a[i] - b[i]);
          max = Math.max(max, diff);
          sum += diff;
        }
        if (
          result.width !== ref.width ||
          result.height !== ref.height ||
          a.length !== b.length ||
          max > 32 ||
          sum > a.length
        )
          throw Error(
            `Preview ${width}x${height} to ${previewSize} max ${max} avg ${sum / a.length}`,
          );
      }
      // A half-level tie can become two byte levels after a grade. Check
      // every intermediate as well as the final picture on an odd-size ramp.
      {
        const width = 195,
          height = 129;
        const imageData = Uint8Array.from({ length: width * height * 4 }, (_, i) =>
          i % 4 === 3 ? 255 : (i >> 2) & 255,
        ).buffer;
        await compare(
          {
            ...request,
            width,
            height,
            imageData,
            chain: [
              step("Anime Tone Bands", 0, { edgeSoftness: 0.02 }),
              step("Levels", 1, { gamma: 0.8 }),
              step("Anime Color Grade", 2, { look: "NEON_NIGHT" }),
              step("Bloom", 3, { threshold: 120, strength: 1, radius: 12 }),
            ],
          },
          "graded ramp",
        );
      }
      // Exact half-level luminance must select the same histogram bin
      // while building each tile and while interpolating from it.
      {
        const width = 193,
          height = 129;
        let seed = 2591;
        const bytes = Uint8Array.from({ length: width * height * 4 }, (_, i) => {
          seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
          return i % 4 === 3 ? 255 : seed >>> 24;
        });
        bytes.set([76, 9, 248, 255, 24, 147, 156, 255, 189, 12, 121, 255]);
        for (const tileSize of [8, 12, 32, 64]) {
          const req = {
            ...request,
            width,
            height,
            imageData: bytes.buffer,
            chain: [step("CLAHE", 0, { tileSize })],
          };
          await compare(req, "CLAHE luminance ties " + tileSize, 0);
          const gl = new Uint8Array((await run(req)).imageData);
          const cpu = new Uint8Array((await run({ ...req, webglAcceleration: false })).imageData);
          if (cpu.some((v, i) => gl[i] !== v))
            throw Error("CLAHE CPU/GL histogram bin mismatch at tile size " + tileSize);
        }
      }
      for (const linearize of [true, false]) {
        const colors = [
          [0, 0, 0, 255],
          [255, 255, 255, 255],
          [255, 0, 0, 255],
        ];
        await compare(
          {
            ...request,
            linearize,
            chain: [
              step("Quantize", 0, {
                palette: { name: "User", options: { colors, colorDistanceAlgorithm: "RGB" } },
              }),
            ],
          },
          "palette",
        );
        for (const filter of ["Ordered", "Quantize"])
          for (const colorDistanceAlgorithm of ["RGB", "OKLAB"]) {
            const { user } = await import("/packages/ditherer-filters/src/palettes/index.ts");
            await compare(
              {
                ...request,
                linearize,
                chain: [
                  step(filter, 0, {
                    palette: {
                      ...user,
                      options: { ...user.defaults, colors, colorDistanceAlgorithm },
                    },
                  }),
                ],
              },
              filter + " " + colorDistanceAlgorithm + " " + linearize,
              0,
            );
          }
        await compare(
          {
            ...request,
            linearize,
            chain: [
              step("Brightness/Contrast", 0, { brightness: 6, contrast: 0.2, highPrecision: true }),
              step("Levels", 1, { blackPoint: 10 }),
              step("Sepia", 2),
              step("Curves", 3),
            ],
          },
          "float",
        );
      }
      for (const name of ["Temporal Edge", "Long Exposure"]) {
        for (const tail of [[], [step("Invert", 1), step("Flip", 2)]]) {
          let prevInputs = {},
            prevOutputs = {};
          for (let n = 0; n < 5; n++) {
            const bytes = Uint8Array.from(new Uint8Array(imageData), (v, i) =>
              i % 4 === 3 ? 255 : (v + n * 23) % 256,
            );
            const req = {
              ...request,
              chain: [step(name), ...tail],
              stepOutputs: false,
              imageData: bytes.buffer,
              prevInputs,
              prevOutputs,
              frameIndex: n,
            };
            const candidate = await computeChain(req);
            const reference = await run(req);
            const expected = new Uint8Array(reference.imageData);
            if (
              !candidate ||
              new Uint8Array(candidate.imageData).some((x, i) => Math.abs(x - expected[i]) > 1)
            )
              throw Error(name + " temporal history mismatch");
            prevInputs = candidate.prevInputs;
            prevOutputs = { 0: candidate.prevOutputs[0].imageData };
            if (n === 2) {
              prevInputs = {};
              prevOutputs = {};
            }
          }
        }
      }
      for (const linearize of [true, false]) {
        for (const mix of [
          { strength: 0.45 },
          { strength: 0.6, linearLight: true },
          { strength: 0.7, mask: { by: "light", at: 0.45, soft: 0.15 } },
          {
            strength: 0.8,
            mask: { by: "color", at: 0.3, soft: 0.16, color: [145, 82, 61], invert: true },
          },
        ])
          await compare(
            {
              ...request,
              linearize,
              chain: [step("Flip", 0), { ...step("Invert", 1), mix }, step("Sepia", 2)],
            },
            "strength " + JSON.stringify(mix),
          );
        for (const blend of [
          "multiply",
          "screen",
          "darken",
          "lighten",
          "difference",
          "overlay",
          "color-dodge",
          "color-burn",
          "luminosity",
          "color",
          undefined,
        ]) {
          const lane = { id: "lane", beside: 1, blend };
          const chain = [
            step("Invert", 0),
            step("Flip", 1),
            { ...step("Grayscale", 2), branch: lane },
            { ...step("Invert", 3), branch: lane },
            step("Flip", 4),
          ];
          await compare({ ...request, linearize, chain }, "join " + blend);
        }
        const chain = [
          step("Flip", 0),
          step("Invert", 1),
          {
            ...step("Grayscale", 2),
            branch: { id: "source", from: "source", blend: "screen", mix: { strength: 0.6 } },
          },
          {
            ...step("Flip", 3),
            branch: {
              id: "other",
              back: 3,
              mix: { strength: 0.75, mask: { by: "dark", at: 0.5, soft: 0.1 } },
            },
          },
          step("Invert", 4),
        ];
        await compare({ ...request, linearize, chain }, "overlapping branches");
      }
      if (names.includes("Toon")) {
        const ramp = Uint8Array.from({ length: 36 }, (_, i) =>
          i % 4 === 3 ? 255 : [0, 3, 7][Math.floor(i / 4) % 3],
        ).buffer;
        if (
          await computeChain({
            ...request,
            chain: [step("Toon")],
            width: 3,
            height: 3,
            imageData: ramp,
          })
        )
          throw Error("Ambiguous Sobel threshold was accepted");
      }
      // Preview taps must not change a later operation or its history.
      for (const chain of [
        [
          step("Brightness/Contrast", 0, { highPrecision: true, brightness: 5.2 }),
          step("Sepia", 1),
          step("Levels", 2),
          step("Flip", 3),
        ],
        [step("Temporal Edge", 0), step("Vignette", 1), step("Flip", 2)],
        [step("Flip", 0), step("Invert", 1), step("Levels", 2), step("Sepia", 3)],
        [step("Invert", 0), step("Posterize", 1), step("Grayscale", 2)],
        [
          step("Invert", 0),
          step("Flip", 1),
          {
            ...step("Grayscale", 2),
            branch: { id: "fromInput", from: "source", blend: "screen", mix: { strength: 0.6 } },
          },
          { ...step("Flip", 3), branch: { id: "fromPrevious", back: 3, mix: { strength: 0.75 } } },
        ],
      ]) {
        const full = await computeChain({ ...request, chain });
        const result = await computeChain({
          ...request,
          stepOutputs: false,
          chain: chain.map((e, i) => (i % 2 === 0 ? { ...e, previewSize: 24 } : e)),
        });
        const finalPixels = new Uint8Array(result?.imageData ?? 0);
        if (!full || !result || new Uint8Array(full.imageData).some((x, i) => x !== finalPixels[i]))
          throw Error("Preview changed output for " + chain[0].filterName);
        if (Object.keys(result.previews ?? {}).join(",") !== "0,2")
          throw Error("Missing or unnecessary previews");
        if (
          Object.keys(result.prevOutputs).length !==
          (chain[0].filterName === "Temporal Edge" ? 1 : 0)
        )
          throw Error("Unexpected full-size step");
        for (const id of ["0", "2"]) {
          const picture = result.previews[id];
          const src = new Uint8Array(full.prevOutputs[id].imageData);
          if (
            picture.width !== 24 ||
            picture.height !== 18 ||
            picture.imageData.byteLength !== 24 * 18 * 4
          )
            throw Error("Wrong preview dimensions");
          const thumb = new Uint8Array(picture.imageData);
          for (let i = 0; i < thumb.length; i++) {
            const p = Math.floor(i / 4);
            const start = ((Math.floor(p / 24) * 4 + 1) * width + (p % 24) * 4 + 1) * 4 + (i % 4);
            const expected =
              (src[start] + src[start + 4] + src[start + width * 4] + src[start + width * 4 + 4]) /
              4;
            if (Math.abs(expected - thumb[i]) > 0.51)
              throw Error("Wrong preview pixels for " + chain[id].filterName);
          }
        }
      }
      // Keep feedback and motion inputs at their own stage boundaries.
      for (const mode of ["BLEND", "RUNNING_AVERAGE"]) {
        const chain = [
          step("Flip", 0),
          step("Temporal Edge", 1),
          step("Gaussian Blur", 2),
          step("Long Exposure", 3, { mode }),
          step("Temporal AA", 4),
          step("Invert", 5),
        ];
        let prevInputs = {},
          prevOutputs = {};
        for (let frame = 0; frame < 6; frame++) {
          const input = Uint8Array.from(new Uint8Array(imageData), (x, i) =>
            i % 4 === 3 ? 255 : (x + frame * 11) % 256,
          ).buffer;
          const req = {
            ...request,
            chain,
            imageData: input,
            prevInputs,
            prevOutputs,
            frameIndex: frame,
            stepOutputs: false,
          };
          const actual = await computeChain(req);
          const ref = await run(req);
          if (
            !actual ||
            Object.keys(actual.prevOutputs).join(",") !== "1,3,4" ||
            Object.keys(actual.prevInputs).join(",") !== "1"
          )
            throw Error("Wrong temporal captures: " + mode);
          const close = (a, b, limit = 1) => {
            const bytes = new Uint8Array(b);
            return new Uint8Array(a).every((v, i) => Math.abs(v - bytes[i]) <= limit);
          };
          if (!close(actual.prevInputs[1], ref.prevInputs[1], 0))
            throw Error("Incorrect temporal input");
          for (const id of ["1", "3", "4"]) {
            if (!close(actual.prevOutputs[id].imageData, ref.prevOutputs[id].imageData))
              throw Error("Incorrect temporal output: " + mode + " frame " + frame + " step " + id);
          }
          if (!close(actual.imageData, ref.imageData)) throw Error("Incorrect temporal tail");
          prevInputs = frame === 3 ? {} : actual.prevInputs;
          prevOutputs =
            frame === 3
              ? {}
              : Object.fromEntries(
                  Object.entries(actual.prevOutputs).map(([id, v]) => [id, v.imageData]),
                );
        }
      }
      for (const mode of ["MAX", "ADDITIVE"]) {
        const chain = [step("Flip", 0), step("Long Exposure", 1, { mode }), step("Temporal AA", 2)];
        const req = { ...request, chain, prevOutputs: { 1: imageData, 2: imageData } };
        await compare(req, "thresholded history " + mode);
        if (await computeChain({ ...req, chain: [step("Gaussian Blur", 0), ...chain.slice(1)] }))
          throw Error("Threshold crossed after an inexact blur");
      }
      const { histogram } = await import("/packages/ditherer-filters/src/gpu/histogram.ts");
      const visible = Uint8ClampedArray.of(
        255,
        0,
        0,
        255,
        0,
        255,
        0,
        0,
        0,
        0,
        255,
        128,
        255,
        0,
        0,
        255,
      );
      const bins = await histogram(visible);
      if (
        JSON.stringify(bins) !==
        JSON.stringify([
          [0xff0000ff, 2],
          [0xff80, 1],
        ])
      )
        throw Error("RGBA histogram mismatch " + JSON.stringify(bins));
      if ((await histogram(new Uint8ClampedArray(visible.length))).length)
        throw Error("stale histogram");
      const alpha = { ...request, chain: [step("Flip")], imageData: imageData.slice(0) };
      new Uint8Array(alpha.imageData)[3] = 32;
      if (await computeChain(alpha)) throw Error("alpha boundary crossed");
      for (const [label, names] of [
        ["color", ["Brightness/Contrast", "Levels", "Sepia", "Curves"]],
        ["spatial", ["Vignette", "Sharpen", "Pixelate"]],
        ["dither", ["Ordered"]],
        ["clahe", ["CLAHE"]],
        ["bloom", ["Bloom"]],
        ["history", ["Temporal Edge"]],
        ["mixed-exact", ["Flip", "Invert", "Floyd-Steinberg"]],
        ["mixed-suffix", ["Floyd-Steinberg", "Vignette", "Pixelate"]],
        ["mixed", ["Vignette", "Sharpen", "Floyd-Steinberg"]],
      ]) {
        const width = 640,
          height = 360;
        const frame = Uint8Array.from({ length: width * height * 4 }, (_, i) =>
          i % 4 === 3 ? 255 : (i * 7 + (i >> 5)) & 255,
        ).buffer;
        const chain = names.map((name, i) => step(name, i));
        const req = { ...request, width, height, imageData: frame, chain, stepOutputs: false };
        const times = [[], []];
        let backend;
        for (let i = 0; i < 12; i++) {
          const t = performance.now();
          const baseline = await run(req);
          const u = performance.now();
          const chosen = await run({ ...req, webgpu: true });
          const v = performance.now();
          if (i >= 7) {
            times[0].push(u - t);
            times[1].push(v - u);
          }
          const b = new Uint8Array(baseline.imageData);
          if (new Uint8Array(chosen.imageData).some((x, j) => Math.abs(x - b[j]) > 1))
            throw Error("Routed pixels differ: " + label);
          backend = chosen.stepTimes.map((t) => t.backend);
        }
        console.log(
          "bench:",
          label,
          JSON.stringify(backend),
          JSON.stringify(times.map((t) => t.sort((a, b) => a - b)[2])),
        );
      }
      if (errors) throw Error(errors + " WebGPU checks failed");
      console.log("bench: passed", names.length, "filters");
    });
  }
} finally {
  await browser?.close();
  await server.close();
}
