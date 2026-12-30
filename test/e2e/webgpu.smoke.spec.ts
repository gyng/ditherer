import { expect, test } from "@playwright/test";
import { startBrowserCoverage, writeBrowserCoverage } from "./browserCoverage";

// CI has no physical GPU. Exercise actual WGSL and readback without
// requiring that a software renderer win any of the timing comparisons.
test.use({
  launchOptions: {
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--enable-unsafe-webgpu"],
  },
});

test("WebGPU draws dithers, restores a lost device and preserves video history", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on("console", (event) => {
    if (event.type() === "error") errors.push(event.text());
    if (event.text().startsWith("bench:")) console.log(event.text());
  });
  await startBrowserCoverage(page);
  await page.goto("/test/e2e/webgpu.html");
  await page.evaluate(() => (window as Window & { checkWebGPU(): Promise<void> }).checkWebGPU());
  expect(errors).toEqual([]);
  await writeBrowserCoverage(page, "webgpu-smoke");
});
