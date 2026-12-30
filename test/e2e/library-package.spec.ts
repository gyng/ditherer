import { expect, test } from "@playwright/test";
import { fileURLToPath } from "node:url";

type LibrarySmokeResult = {
  status: "ok" | "failed";
  catalogSize?: number;
  directFilter?: string;
  lazyFilter?: string;
  steps?: string[];
  frameIndex?: number;
  pixels?: number[];
  workerSteps?: string[];
  workerPixels?: number[];
  workerBackend?: string;
  wasmInitialized?: boolean;
  disposed?: boolean;
  error?: string;
};

test("built filter package imports and processes a canvas", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));

  await page.goto("/");
  await expect(page.getByTestId("status")).toHaveText(/ok|failed/);

  const result = await page.evaluate(
    () => (window as unknown as { __librarySmoke?: LibrarySmokeResult }).__librarySmoke,
  );
  expect(result, result?.error).toMatchObject({
    status: "ok",
    directFilter: "Grayscale",
    lazyFilter: "Grayscale",
    steps: ["Grayscale"],
    frameIndex: 1,
    workerSteps: ["Grayscale"],
  });
  expect(result?.catalogSize).toBeGreaterThan(300);
  expect(result?.pixels).toHaveLength(8);
  expect(result?.workerPixels).toHaveLength(8);
  expect(typeof result?.wasmInitialized).toBe("boolean");
  expect(result?.disposed).toBe(true);
  expect(errors).toEqual([]);
});

test("the installed production worker fetches WebGPU only on opt-in below a nested base URL", async ({
  page,
}, info) => {
  const { build, preview } = await import("vite");
  const config = {
    root: fileURLToPath(new URL("../../examples/filter-library/", import.meta.url)),
    configFile: false,
    logLevel: "error",
    base: "/examples/filters/",
    worker: { format: "es" },
    build: { outDir: info.outputPath("consumer"), emptyOutDir: true },
  } as const;
  await build(config);
  const server = await preview({ ...config, preview: { host: "127.0.0.1", port: 0 } });
  try {
    const url = server.resolvedUrls!.local[0];
    const requests: string[] = [];
    page.on("request", (request) => {
      if (/\/route-[^/]+\.js$/.test(request.url())) requests.push(request.url());
    });
    const run = async (url: string) => {
      await page.goto(url);
      await expect(page.getByTestId("status")).toHaveText("ok");
      return page.evaluate(
        () => (window as unknown as { __librarySmoke: LibrarySmokeResult }).__librarySmoke,
      );
    };
    const original = await run(url);
    expect(requests).toHaveLength(0);
    const available = await page.evaluate(async () => {
      if (!navigator.gpu) return "missing";
      return (await navigator.gpu.requestAdapter().catch(() => null)) ? "adapter" : "denied";
    });
    const enabled = await run(url + "?webgpu=1");
    expect(enabled.workerPixels).toEqual(original.workerPixels);
    expect(requests.length > 0).toBe(available !== "missing");
    if (available === "adapter") expect(enabled.workerBackend).toBe("WebGPU");
    else expect(enabled.workerBackend).not.toBe("WebGPU");
  } finally {
    await server.close();
  }
});
