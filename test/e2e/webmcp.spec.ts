import { expect, type Page } from "@playwright/test";
import {
  canvasPixels,
  expectCommandValue,
  expectSteps,
  menu,
  openApp,
  result,
  runCommand,
  stepSettings,
  test,
} from "./app";

test.skip(process.env.PLAYWRIGHT_WEBMCP !== "1", "Run with PLAYWRIGHT_WEBMCP=1 and Chrome 159+");

const watchErrors = (page: Page) => {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  return errors;
};

const PIXEL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL4WQAAAABJRU5ErkJggg==";

const openReady = async (page: Page, media?: string) => {
  await openApp(page, media);
  await expectCommandValue(page, "Settings", "WebMCP", "Ready");
};

/** Runs a tool as an agent does, through the browser. */
const run = <T = Record<string, unknown>>(page: Page, tool: string, args = {}): Promise<T> =>
  page.evaluate(
    async ({ tool, args }) => {
      const context = document.modelContext!;
      const found = (await context.getTools!()).find(({ name }) => name === `ditherer.${tool}`);
      if (!found) throw new Error(`Missing WebMCP tool: ${tool}`);
      const value = await context.executeTool!(found, args as never);
      return typeof value === "string" ? JSON.parse(value) : value;
    },
    { tool, args },
  ) as Promise<T>;

test("an agent finds, previews, sets, changes and undoes filters", async ({ page }) => {
  const errors = watchErrors(page);
  await openReady(page);
  const before = await canvasPixels(result(page));

  const { filters } = await run<{ filters: { name: string }[] }>(page, "listFilters", {
    query: "floyd steinberg",
  });
  expect(filters.map(({ name }) => name)).toContain("Floyd-Steinberg");
  const { options } = await run<{ options: object }>(page, "describeFilter", { name: "Pixelate" });
  expect(Object.keys(options).length).toBeGreaterThan(0);

  const filtersToTry = [{ name: "Grayscale" }, { name: "Invert", strength: 50 }];
  const preview = await run(page, "preview", { filters: filtersToTry, size: 128 });
  expect(preview.dataUrl).toMatch(/^data:image\/webp;base64,/);
  expect(preview.colors).toBeGreaterThan(0);
  expect(await canvasPixels(result(page))).toBe(before);
  await expectSteps(page, ["Floyd-Steinberg"]);

  // The result is on screen when the tool returns.
  expect(await run(page, "setChain", { filters: filtersToTry })).toMatchObject({ rendered: true });
  await expectSteps(page, ["Grayscale", "Invert"]);
  const set = await canvasPixels(result(page));
  expect(set).not.toBe(before);
  expect(await run(page, "updateFilter", { index: 1, strength: 100 })).toMatchObject({
    rendered: true,
  });
  expect(await canvasPixels(result(page))).not.toBe(set);

  await run(page, "undo");
  await run(page, "undo");
  await expectSteps(page, ["Floyd-Steinberg"]);
  await run(page, "updateFilter", { index: 0, options: { serpentine: false } });
  await expect(
    stepSettings(page, "Floyd-Steinberg").getByRole("switch", { name: "Serpentine" }),
  ).not.toBeChecked();

  expect(await run(page, "setChain", { filters: [{ name: "Floyd" }] })).toMatchObject({
    error: expect.stringContaining("Did you mean"),
  });

  await runCommand(page, "WebMCP");
  await expect(menu(page)).toHaveCount(0);
  await expect(page.getByRole("dialog")).toContainText("11 tools are ready");
  expect(errors).toEqual([]);
});

test("an agent applies a preset, loads media and exports", async ({ page }) => {
  const errors = watchErrors(page);
  await openReady(page);
  const { presets } = await run<{ presets: { name: string; filters: string[] }[] }>(
    page,
    "listPresets",
    { limit: 1 },
  );
  await run(page, "setChain", { preset: presets[0].name });
  await expectSteps(page, presets[0].filters);

  expect(await run(page, "loadMedia", { dataUrl: PIXEL, filename: "pixel.png" })).toMatchObject({
    filename: "pixel.png",
    mimeType: "image/png",
  });
  const image = await run(page, "exportImage", { format: "png", returnDataUrl: true });
  expect(image.width).toBe(image.height);
  expect(image.dataUrl).toMatch(/^data:image\/png;base64,/);
  const video = await run(page, "exportVideo", { durationSeconds: 1, fps: 30 });
  expect(video.mimeType).toContain("video/webm");
  expect(video.sizeBytes).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test("an agent changes the chain while a video plays", async ({ page }) => {
  await openReady(page, "video:akiyo.mp4");
  expect(await run(page, "setChain", { filters: [{ name: "Invert" }] })).toMatchObject({
    rendered: true,
  });
  expect(await run(page, "getCurrentChain")).toMatchObject({
    source: { kind: "video" },
    chain: [{ name: "Invert", strength: 100 }],
  });
  expect(await run(page, "preview", { size: 64 })).toMatchObject({ width: 64 });
});
