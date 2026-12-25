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
  watchErrors,
} from "./app";

test.skip(process.env.PLAYWRIGHT_WEBMCP !== "1", "Run with PLAYWRIGHT_WEBMCP=1 and Chrome 159+");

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
  await expect(page.getByRole("dialog")).toContainText("17 tools are ready");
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

test("an agent draws, writes, moves layers and undoes it", async ({ page }) => {
  const errors = watchErrors(page);
  await openReady(page);
  expect(await run(page, "newCanvas", { width: 32, height: 24, color: "#ffffff" })).toEqual({
    width: 32,
    height: 24,
  });
  await run(page, "setChain", { filters: [{ name: "Invert", enabled: false }] });
  const red = () =>
    result(page).evaluate((canvas: HTMLCanvasElement) => {
      const { data } = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
      let found = 0;
      for (let i = 0; i < data.length; i += 4)
        if (data[i] === 255 && data[i + 1] === 0 && data[i + 2] === 0) found += 1;
      return found;
    });
  const drawn = await run<{ layer: string; rendered: boolean }>(page, "draw", {
    strokes: [
      {
        tool: "pencil",
        color: "#ff0000",
        points: [
          [2.5, 2.5],
          [9.5, 2.5],
        ],
      },
      {
        tool: "pencil",
        color: "#ff0000",
        points: [
          [2.5, 6.5],
          [9.5, 6.5],
        ],
        dither: { pattern: "bayer", shade: 50 },
      },
    ],
  });
  expect(drawn.rendered).toBe(true);
  expect(await red()).toBe(8 + 4);

  // More goes on the same layer, and a move takes all of it along.
  await run(page, "draw", {
    strokes: [{ tool: "pencil", color: "#ff0000", points: [[28.5, 9.5]] }],
  });
  await run(page, "setLayer", { id: drawn.layer, x: 5 });
  expect(await red()).toBe(8 + 4);
  await run(page, "undo");
  expect(await red()).toBe(8 + 4 + 1);

  const { layers } = await run<{ layers: { kind: string; text?: string }[] }>(page, "setLayer", {
    text: "Hi",
    x: 4,
    y: 10,
    fontSize: 8,
    position: 0,
  });
  expect(layers.map(({ kind }) => kind)).toEqual(["text", "paint"]);
  expect(await run(page, "getCurrentChain")).toMatchObject({
    source: { width: 32, height: 24 },
    layers: [{ text: "Hi", x: 4, y: 10 }, { strokes: 3 }],
  });
  expect(errors).toEqual([]);
});

test("an agent animates frame by frame", async ({ page }) => {
  await openReady(page);
  await run(page, "newCanvas", { width: 16, height: 16, color: "#ffffff" });
  await run(page, "setChain", { filters: [{ name: "Invert", enabled: false }] });
  const started = await run<{ animation: unknown; rendered: boolean }>(page, "setFrames", {
    frames: 3,
    fps: 6,
  });
  expect(started).toMatchObject({
    animation: { frames: 3, fps: 6, shown: 1 },
    rendered: true,
  });
  for (const frame of [1, 2, 3])
    await run(page, "draw", {
      frame,
      strokes: [{ tool: "pencil", color: "#ff0000", points: [[frame + 0.5, 5.5]] }],
    });
  const where = () =>
    result(page).evaluate((canvas: HTMLCanvasElement) => {
      const { data } = canvas.getContext("2d")!.getImageData(0, 5, canvas.width, 1);
      return [...data].findIndex((value, at) => at % 4 === 1 && value === 0) >> 2;
    });
  expect(await where()).toBe(3);
  expect(await run(page, "setFrames", { show: 1 })).toMatchObject({ rendered: true });
  expect(await where()).toBe(1);
  const { layers } = await run<{ layers: { frame: number }[] }>(page, "getCurrentChain");
  expect(layers.map(({ frame }) => frame)).toEqual([1, 2, 3]);
  expect(await run(page, "draw", { frame: 9, strokes: [{}] })).toEqual({
    error: "frame must be a number from 1 to 3",
  });
  // They play while a video is made.
  const seen = page.evaluate(async () => {
    const canvas = document.querySelector<HTMLCanvasElement>('canvas[aria-label="Result"]')!;
    const pictures = new Set<string>();
    const until = performance.now() + 2500;
    while (performance.now() < until) {
      pictures.add(canvas.toDataURL());
      await new Promise(requestAnimationFrame);
    }
    return pictures.size;
  });
  await run(page, "exportVideo", { durationSeconds: 2, fps: 30 });
  expect(await seen).toBe(3);
  expect(await where()).toBe(1);
  // Over a video, what is drawn is on every frame, and the frames can be taken away.
  await run(page, "loadMedia", { url: "/test-assets/video/akiyo.mp4" });
  const drawn = await run<{ layers: { frame?: number }[] }>(page, "draw", {
    strokes: [{ tool: "pencil", points: [[5, 5]] }],
  });
  expect(drawn.layers.filter(({ frame }) => frame === undefined)).toHaveLength(1);
  expect(await run(page, "setFrames", { stop: true })).toMatchObject({ animation: null });
});

/** Of the result, as red, green, blue and alpha. */
const pixel = (page: Page, x: number, y: number) =>
  result(page).evaluate(
    (canvas: HTMLCanvasElement, [x, y]) => [
      ...canvas.getContext("2d")!.getImageData(x, y, 1, 1).data,
    ],
    [x, y] as const,
  );

test("an agent repeats, cuts, marks a filter area and crops", async ({ page }) => {
  const errors = watchErrors(page);
  await openReady(page);
  const red = [255, 0, 0, 255];
  const white = [255, 255, 255, 255];
  await run(page, "newCanvas", { width: 40, height: 40, color: "#ffffff" });
  await run(page, "setChain", { filters: [{ name: "Invert", enabled: false }] });
  const dot = (x: number, y: number) => ({ tool: "pencil", color: "#ff0000", points: [[x, y]] });
  await run(page, "draw", {
    strokes: [dot(2.5, 3.5), dot(10.5, 3.5)],
    symmetry: { across: true, down: true },
  });
  expect(await pixel(page, 2, 3)).toEqual(red);
  expect(await pixel(page, 37, 3)).toEqual(red);
  expect(await pixel(page, 37, 36)).toEqual(red);

  // Only what lies between the corners goes.
  const corners = [
    [0, 0],
    [8, 0],
    [8, 8],
    [0, 8],
  ];
  await run(page, "draw", { strokes: [{ tool: "cut", points: corners }] });
  expect(await pixel(page, 2, 3)).toEqual(white);
  expect(await pixel(page, 10, 3)).toEqual(red);

  const { layer } = await run<{ layer: string }>(page, "draw", {
    layer: "newArea",
    strokes: [{ tool: "brush", size: 12, points: [[20, 20]] }],
  });
  await run(page, "setChain", { area: layer, filters: [{ name: "Invert" }] });
  expect(await pixel(page, 20, 20)).toEqual([0, 0, 0, 255]);
  expect(await pixel(page, 4, 20)).toEqual(white);
  // The rest keeps its own filters, and can be gone back to.
  await run(page, "setChain", { area: "picture", filters: [{ name: "Grayscale" }] });
  expect(await run(page, "getCurrentChain")).toMatchObject({
    chain: [{ name: "Grayscale" }, { name: "Invert", areaId: layer }],
  });
  expect(await pixel(page, 20, 20)).toEqual([0, 0, 0, 255]);

  expect(
    await run(page, "resizePicture", { mode: "crop", x: 10, y: 10, width: 20, height: 16 }),
  ).toMatchObject({ width: 20, height: 16 });
  expect(await pixel(page, 10, 10)).toEqual([0, 0, 0, 255]);
  await run(page, "undo");
  expect(await run(page, "getCurrentChain")).toMatchObject({ source: { width: 40, height: 40 } });
  expect(await run(page, "draw", { strokes: [{ tool: "cut", points: [[1, 1]] }] })).toMatchObject({
    error: expect.stringContaining("three corners"),
  });
  // Repetitions count as well.
  expect(
    await run(page, "draw", {
      strokes: Array.from({ length: 50 }, () => dot(5, 5)),
      symmetry: { turns: 12 },
    }),
  ).toMatchObject({ error: expect.stringContaining("600 strokes") });
  expect(errors).toEqual([]);
});

test("an agent works on the pictures of a project", async ({ page }) => {
  await openReady(page);
  await run(page, "newCanvas", { width: 20, height: 20, color: "#ff0000" });
  expect(await run(page, "setProject", { name: "Set" })).toMatchObject({
    open: { name: "Set", pictures: ["Canvas"], shown: 1 },
  });
  await run(page, "loadMedia", { dataUrl: PIXEL, filename: "dot.png" });
  expect(await run(page, "setProject")).toMatchObject({
    open: { pictures: ["Canvas", "dot.png"], shown: 2 },
    kept: [{ name: "Set", pictures: 2 }],
  });
  expect(await run(page, "setProject", { picture: 1 })).toMatchObject({ open: { shown: 1 } });
  expect(await run(page, "getCurrentChain")).toMatchObject({ source: { width: 20, height: 20 } });

  expect(await run(page, "setProject", { close: true })).toMatchObject({ open: null });
  await run(page, "newCanvas", { width: 8, height: 8 });
  expect(await run(page, "setProject", { name: "Set" })).toMatchObject({
    open: { name: "Set", pictures: ["Canvas", "dot.png"] },
  });
});
