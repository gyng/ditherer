import { chromium } from "playwright";
import { createServer } from "vite";
const server = await createServer({
  server: { port: 4327, host: "127.0.0.1", strictPort: true },
  logLevel: "error",
});
await server.listen();
let browser;
try {
  browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    args: process.env.PLAYWRIGHT_GPU
      ? ["--use-angle=" + (process.env.PLAYWRIGHT_ANGLE || "gl")]
      : ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
  });
  const page = await browser.newPage();
  await page.route("**/bench.html", (route) =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html>" }),
  );
  await page.goto("http://127.0.0.1:4327/bench.html");
  page.on("console", (msg) => {
    if (msg.text().startsWith("bench:")) console.log(msg.text());
  });
  await page.evaluate(async () => {
    const { runWorkerFilterRequest: run } =
      await import("/packages/ditherer-filters/src/workers/filterWorker.ts");
    const { getGLCtx } = await import("/packages/ditherer-filters/src/gl/index.ts");
    const { gl } = getGLCtx();
    console.log(
      "bench:",
      gl.getParameter(gl.getExtension("WEBGL_debug_renderer_info").UNMASKED_RENDERER_WEBGL),
    );
    const adjust = { brightness: 4, contrast: 0.1, exposure: 1.2, gamma: 1.3 };
    // Browsers without workers also preview steps inside high-precision
    // groups. Capturing an intermediate must not round the live chain.
    {
      const { runFilterChain } = await import("/packages/ditherer-filters/src/runtime.ts");
      const { releasePooledCanvas } = await import("/packages/ditherer-filters/src/index.ts");
      const input = document.createElement("canvas");
      input.width = 256;
      input.height = 1;
      const ctx = input.getContext("2d");
      const image = ctx.createImageData(256, 1);
      image.data.set(
        Array.from({ length: 1024 }, (_, i) =>
          i % 4 === 3 ? 255 : ((i >> 2) + 37 * (i % 4)) % 256,
        ),
      );
      ctx.putImageData(image, 0, 0);
      const read = (canvas) => canvas.getContext("2d").getImageData(0, 0, 256, 1).data;
      const chain = [
        { id: "a", filter: "Brightness/Contrast", options: { ...adjust, highPrecision: true } },
        { id: "b", filter: "Invert", options: { invertG: true, invertB: false } },
        { id: "c", filter: "Posterize", options: { levels: 8 } },
      ];
      const reference = await runFilterChain(input, chain);
      const steps = new Map();
      const sparse = await runFilterChain(
        input,
        chain,
        {},
        {
          retainStepCanvases: false,
          previewStep: (id) => id === "b",
          onStep: (step) => steps.set(step.id, read(step.canvas)),
        },
      );
      if (steps.has("a") || !steps.has("b") || !steps.has("c"))
        throw Error("Expected only one requested intermediate and the final step");
      for (const step of reference.steps) {
        const observed = steps.get(step.id);
        if (observed && read(step.canvas).some((v, i) => v !== observed[i]))
          throw Error("High-precision result changed when inspecting step " + step.id);
        releasePooledCanvas(step.canvas);
      }
      releasePooledCanvas(sparse.canvas);
      console.log("bench: sparse high-precision previews match with and without step retention");
    }
    for (const [width, height] of [
      [640, 360],
      [1280, 720],
    ]) {
      const imageData = Uint8ClampedArray.from({ length: width * height * 4 }, (_, i) =>
        i % 4 === 3 ? 255 : (Math.imul(i + 1, 2654435761) >>> 11) & 255,
      ).buffer;
      if (navigator.gpu) {
        const chain = ["Invert", "Posterize", "Grayscale"].map((filterName, id) => ({
          filterName,
          displayName: filterName,
          id: String(id),
          options: { invertR: true, invertB: true, levels: 6 },
        }));
        const times = [[], []];
        let supported = true;
        for (let n = 0; n < 14 && supported; n++) {
          let first;
          for (const mode of [0, 1]) {
            const start = performance.now();
            const result = await run({
              imageData,
              width,
              height,
              chain,
              frameIndex: n,
              isAnimating: true,
              linearize: false,
              stepOutputs: false,
              webgpu: !!mode,
              webglAcceleration: true,
              prevInputs: {},
              prevOutputs: {},
              emaMaps: {},
            });
            if (n >= 3) times[mode].push(performance.now() - start);
            if (mode === 0) first = new Uint8Array(result.imageData);
            else if (result.stepTimes[0].backend !== "WebGPU") {
              supported = false;
              break;
            } else if (!new Uint8Array(result.imageData).every((v, i) => v === first[i]))
              throw Error("WebGPU pixels differ");
          }
        }
        if (supported && width === 640) {
          const { workerRPC } = await import("/packages/ditherer-filters/src/workers/workerRPC.ts");
          for (let levels = 2; levels <= 32; levels++) {
            chain[1].options.levels = levels;
            const draw = (webgpu) =>
              workerRPC(
                {
                  width: 256,
                  height: 1,
                  imageData: Uint8Array.from({ length: 1024 }, (_, i) =>
                    i % 4 === 3 ? 255 : ((i >> 2) + (i % 4) * 37) % 256,
                  ).buffer,
                  chain,
                  frameIndex: 0,
                  isAnimating: false,
                  linearize: false,
                  stepOutputs: true,
                  shareFinalOutput: levels % 2 === 0,
                  webgpu,
                  webglAcceleration: true,
                  prevInputs: {},
                  prevOutputs: {},
                  emaMaps: {},
                },
                [],
              );
            const a = await draw(false),
              b = await draw(true);
            if (b.stepTimes[0].backend !== "WebGPU") throw Error("Worker failed to use WebGPU");
            for (const result of [a, b]) {
              const shared = result.imageData === result.prevOutputs[chain.at(-1).id].imageData;
              if (shared !== (levels % 2 === 0))
                throw Error("Worker changed final buffer ownership");
            }
            for (const { id } of chain) {
              const pixels = new Uint8Array(a.prevOutputs[id].imageData);
              if (!new Uint8Array(b.prevOutputs[id].imageData).every((v, i) => v === pixels[i]))
                throw Error("WebGPU preview mismatch " + levels + " step " + id);
            }
          }
          console.log("bench: WebGPU worker step outputs match at all 31 posterize levels");
        }
        console.log(
          "bench:",
          width,
          "WebGL / WebGPU ms",
          supported ? JSON.stringify(times.map((t) => t.sort((a, b) => a - b)[5])) : "unavailable",
        );
      }
      for (const length of [2, 4, 9, 3]) {
        const chain = (
          length === 3
            ? ["Woven Cloth", "Knitted", "Frost"].map((name) => [name, {}])
            : [
                ["Brightness/Contrast", adjust],
                ["Invert", { invertR: true, invertG: true, invertB: false, invertA: false }],
                ["Grayscale", {}],
                ["Brightness/Contrast", adjust],
                [
                  "Levels",
                  {
                    blackPoint: 9,
                    whitePoint: 246,
                    gamma: 1.1,
                    outputBlack: 3,
                    outputWhite: 250,
                    palette: { options: { levels: 256 } },
                  },
                ],
                ["Sepia", { intensity: 0.7 }],
                [
                  "Curves",
                  {
                    points: "[[0,0],[100,140],[255,255]]",
                    channel: "RGB",
                    palette: { options: { levels: 256 } },
                  },
                ],
                ["Posterize", { levels: 6 }],
                [
                  "Curves",
                  {
                    points: "[[0,1],[1,0]]",
                    channel: "LUMA",
                    palette: { options: { levels: 256 } },
                  },
                ],
              ]
        )
          .slice(0, length)
          .map(([filterName, options], id) => ({
            id: String(id),
            displayName: filterName,
            filterName,
            options,
          }));
        const samples = [[], []];
        let reference;
        for (let n = 0; n < 14; n++)
          for (const mode of n % 2 ? [1, 0] : [0, 1]) {
            const t = performance.now();
            const result = await run({
              width,
              height,
              imageData,
              chain,
              stepOutputs: false,
              autoFuse: !!mode,
              frameIndex: n,
              isAnimating: true,
              linearize: true,
              wasmAcceleration: false,
              webglAcceleration: true,
              prevOutputs: {},
              prevInputs: {},
              emaMaps: {},
            });
            const elapsed = performance.now() - t;
            if (n >= 3) samples[mode].push(elapsed);
            if (n === 0) {
              if (
                mode !==
                Number(result.stepTimes[0].backend === (length === 3 ? "Resident" : "Fused"))
              )
                throw Error("Unexpected backend");
              const bytes = new Uint8Array(result.imageData);
              if (!mode) reference = bytes;
              else {
                if (!bytes.every((x, i) => x === reference[i]))
                  throw Error(
                    "Pixel mismatch at " + width + " × " + height + " for " + length + " steps",
                  );
                console.log(
                  "bench:",
                  width,
                  height,
                  length,
                  "different bytes",
                  bytes.reduce((s, x, i) => s + Number(x !== reference[i]), 0),
                );
              }
            }
          }
        const median = (s) => s.slice().sort((a, b) => a - b)[5];
        if (length >= 4 && median(samples[1]) > 1.15 * median(samples[0]))
          throw Error("Fused median regressed over 15% relative to separate passes");
        console.log(
          "bench:",
          width,
          height,
          length,
          "steps separate/fused ms p25 median p75",
          JSON.stringify(
            samples.map((s) => {
              s.sort((a, b) => a - b);
              return [2, 5, 8].map((i) => +s[i].toFixed(2));
            }),
          ),
        );
      }
    }
  });
} finally {
  await browser?.close();
  await server.close();
}
