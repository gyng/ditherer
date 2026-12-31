import { watchShow, checkGrowth, listenerWindow } from "./liveSoak";
import { expect, type Page } from "@playwright/test";
import {
  canvasPixels,
  expectCommandValue,
  expectDrawn,
  expectSteps,
  menu,
  openApp,
  result,
  runCommand,
  stepSettings,
  test,
  watchErrors,
} from "./app";

test.skip(
  process.env.PLAYWRIGHT_WEBMCP !== "1",
  "Run with PLAYWRIGHT_WEBMCP=1 in Chrome with WebMCP testing enabled",
);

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
      // Chrome 155 accepts objects. Earlier builds reject the input before
      // calling the tool. Never replay a command after it has run.
      const value = await context.executeTool!(found, args).catch((error: unknown) => {
        if (error instanceof Error && error.message.startsWith("Failed to parse input"))
          return context.executeTool!(found, JSON.stringify(args));
        throw error;
      });
      return typeof value === "string" ? JSON.parse(value) : value;
    },
    { tool, args },
  ) as Promise<T>;

test("Settings and Live share access, revoke the tools and leave the show running", async ({
  page,
}) => {
  const errors = watchErrors(page);
  const count = () =>
    page.evaluate(
      async () =>
        (await document.modelContext!.getTools!()).filter((t) => t.name.startsWith("ditherer."))
          .length,
    );
  await openReady(page);
  await expect.poll(count).toBe(23);
  const settings = page.getByRole("dialog", { name: "Settings", exact: true });
  const live = page.getByRole("dialog", { name: "Live", exact: true });
  const toggle = page.getByRole("switch", { name: "WebMCP" });
  await runCommand(page, "Theme");
  await expect(settings).toContainText("Ready · 23 tools");
  await expect(toggle).toBeChecked();
  await toggle.press("Space");
  await expect.poll(count).toBe(0);
  await settings.getByRole("button", { name: "Close", exact: true }).click();
  await expectCommandValue(page, "Settings", "WebMCP", "Off");
  await page.reload();
  await expectCommandValue(page, "Settings", "WebMCP", "Off");
  await expect.poll(count).toBe(0);
  await page.keyboard.press("Shift+J");
  await expect(live).toBeVisible();
  await live.getByRole("tab", { name: "Setup", exact: true }).click();
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await expect.poll(count).toBe(23);
  const queued = await run(page, "liveCue", { action: "stop", when: "inBars", bars: 32 });
  expect(queued.status).toBe("pending");
  await expect(live).toContainText("Agent playing");
  await toggle.click();
  await expect.poll(count).toBe(0);
  await expect(live).toContainText("Manual");
  await expect(live.getByRole("button", { name: "End show" })).toBeEnabled();
  await toggle.click();
  await expect(live).toContainText("Ready · 23 tools");
  expect(await run(page, "liveState", { id: queued.id })).toMatchObject({
    active: true,
    agent: "idle",
    clock: { running: true },
    queue: [],
    cue: { status: "cancelled" },
  });
  await live.getByRole("button", { name: "Close", exact: true }).click();
  await runCommand(page, "Theme");
  await expect(toggle).toBeChecked();
  expect(errors).toEqual([]);
});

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

  const checked = await run(page, "describeFilter", {
    name: "Custom shader",
    shaderDraft: "// knob1: Shift\nvec3 shade(vec2 p){return src(p+u_macro1*10.0);}",
  });
  expect(checked.draft).toMatchObject({ labels: { knob1: "Shift" } });
  expect(await canvasPixels(result(page))).toBe(before);
  const extracted = await run(page, "exportImage", { extractPalette: "DISTINCT", colorCount: 5 });
  expect(extracted.colors).toHaveLength(5);
  const stats = await run(page, "exportImage", { inspectPalette: true });
  expect(stats.visible).toBeGreaterThan(0);
  const pattern = await run(page, "exportImage", { pattern: "Stitches", returnDataUrl: true });
  expect(pattern.dataUrl).toMatch(/^data:text\/html;base64,/);
  expect(await run(page, "mapGamut")).toMatchObject({ count: 0, floating: true });
  const filtersToTry = [{ name: "Grayscale" }, { name: "Invert", strength: 50, linearLight: true }];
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
  await expect(page.getByRole("dialog")).toContainText("23 tools are ready");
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

test("an agent runs a silent show and cannot undo a person's takeover", async ({ page }) => {
  await openReady(page);
  const before = await run(page, "getCurrentChain");
  const cue = (args: object) => run(page, "liveCue", args);
  expect(await cue({ action: "window" })).toMatchObject({
    error: expect.stringContaining("Open output"),
  });
  await cue({ action: "tempo", bpm: 180 });
  await cue({ action: "hold", signal: "bass", value: 0.4 });
  const next = await cue({ action: "freeze", on: true, when: "nextBeat" });
  await expect
    .poll(() => run(page, "liveState", { id: next.id }))
    .toMatchObject({
      clock: { bpm: 180 },
      signals: { bass: { driver: "agent", value: 0.4 } },
      cue: { status: "done" },
      output: { freeze: true },
    });
  expect((await run(page, "liveState", { picture: true })).picture).toMatch(/^data:image\/jpeg/);
  const queued = await cue({ action: "blackout", on: true, when: "inBars", bars: 32 });
  await page.keyboard.press("Shift+J");
  await expect(page.getByRole("dialog", { name: "Live" })).toContainText("Agent playing");
  await page.keyboard.press("5");
  expect(await run(page, "liveState", { id: queued.id })).toMatchObject({
    queue: [],
    agent: "blocked",
    cue: { status: "cancelled" },
  });
  expect(await cue({ action: "start" })).toHaveProperty("error");
  expect(await run(page, "setChain", { filters: [{ name: "Invert" }] })).toHaveProperty("error");
  expect((await run(page, "getCurrentChain")).chain).toEqual(before.chain);
});

test("a silent agent cues media, a pad and a parameter ramp without changing the open project", async ({
  page,
}) => {
  await openReady(page);
  const before = await run(page, "getCurrentChain");
  const bin = (args: object) => run(page, "liveBin", args);
  const cue = (args: object) => run(page, "liveCue", args);
  const done = async (args: object) => {
    const { id } = await cue(args);
    expect(id).toEqual(expect.any(Number));
    await expect
      .poll(() => run(page, "liveState", { id }))
      .toMatchObject({ cue: { status: "done" } });
  };
  expect(await bin({ action: "preload", media: "camera" })).toHaveProperty("error");
  const { media } = await bin({ action: "add", url: PIXEL, name: "dot" });
  expect(await bin({ action: "preload", media })).toMatchObject({
    state: "ready",
    width: 1,
    height: 1,
    thumbnail: expect.stringContaining("data:image/jpeg"),
  });
  await done({
    action: "look",
    filters: [{ name: "Posterize", options: { levels: 4 } }],
    transition: 0,
  });
  await done({
    action: "parameter",
    index: 0,
    option: "levels",
    target: 8,
    beats: 1,
    when: "nextBeat",
  });
  await expect
    .poll(() => run(page, "liveState"))
    .toMatchObject({ program: { filters: [{ options: { levels: 8 } }] } });
  await done({ action: "media", media, when: "nextBeat", transition: 1 });
  expect(await cue({ action: "media", media: "test:akiyo.mp4" })).toMatchObject({
    status: "failed",
  });
  expect(await run(page, "liveState")).toMatchObject({ program: { media } });
  const clip = "test:akiyo.mp4";
  expect(await bin({ action: "preload", media: clip, start: 0.25 })).toMatchObject({
    state: "ready",
    duration: expect.any(Number),
  });
  await bin({
    action: "assign",
    pad: 2,
    content: { action: "media", media: clip, in: 0.1, out: 1, start: 0.25, loop: true, speed: 0.5 },
  });
  await done({ action: "pad", pad: 2, when: "nextBar" });
  await expect
    .poll(() => run(page, "liveState"))
    .toMatchObject({ program: { media: clip, clip: { begin: 0.1, out: 1, speed: 0.5 } } });
  await done({ action: "look", preset: "Amber Terminal", when: "nextBeat" });
  expect((await run(page, "getCurrentChain")).chain).toEqual(before.chain);
});

test("agent mappings and pads stay in the show until kept", async ({ page }) => {
  await openReady(page);
  const cue = (args: object) => run(page, "liveCue", args);
  const bin = (args: object) => run(page, "liveBin", args);
  const assign = async () => {
    const content = { action: "look", preset: "Amber Terminal" };
    const result = await bin({ action: "assign", pad: 1, content });
    expect(result.error).toBeUndefined();
    const kept = { ...content, preset: "amber-terminal" };
    expect(result.pads).toMatchObject([kept, null, null, null, null, null, null, null]);
  };
  const read = () => run(page, "liveState", { mappings: true });
  const add = {
    action: "mapping",
    operation: "add",
    signal: "bass",
    index: 0,
    option: "temporalBleed",
    weight: 0.25,
  };
  expect(await cue({ ...add, project: true })).toMatchObject({ status: "done" });
  expect(await read()).toMatchObject({
    active: false,
    mappings: { connections: [{ weight: 0.25 }] },
  });
  await assign();
  const { id } = await cue({ ...add, operation: "change", weight: -0.5, when: "nextBeat" });
  await expect
    .poll(() => run(page, "liveState", { id, mappings: true }))
    .toMatchObject({ cue: { status: "done" }, mappings: { connections: [{ weight: -0.5 }] } });
  await page.keyboard.press("Shift+J");
  const live = page.getByRole("dialog", { name: "Live" });
  await live.getByRole("button", { name: "Take over" }).click();
  await live.getByRole("tab", { name: "Media", exact: true }).click();
  await live.getByRole("button", { name: "Restore my pads" }).click();
  await live.getByRole("tab", { name: "Play", exact: true }).click();
  await expect(live.getByRole("button", { name: "Pad 1 · Empty" })).toBeDisabled();
  await live.getByRole("button", { name: "End show" }).click();
  expect(await read()).toMatchObject({
    active: false,
    mappings: { connections: [{ weight: 0.25 }] },
  });
  await live.getByRole("button", { name: "Allow agents" }).click();
  await assign();
  await expect(live.getByRole("button", { name: "Pad 1 · Amber Terminal" })).toBeEnabled();
  await live.getByRole("tab", { name: "Media", exact: true }).click();
  await live.getByRole("button", { name: "Keep this set" }).click();
  await expect(live.getByRole("button", { name: "Keep this set" })).toHaveCount(0);
  await live.getByRole("button", { name: "End show" }).click();
  await live.getByRole("button", { name: "Start show" }).click();
  await live.getByRole("tab", { name: "Play", exact: true }).click();
  await expect(live.getByRole("button", { name: "Pad 1 · Amber Terminal" })).toBeEnabled();
});

test("Live soak with a scripted agent and bounded resources", async ({ page }, info) => {
  const seconds = Number(process.env.LIVE_SOAK_SECONDS ?? 8);
  expect(Number.isFinite(seconds) && seconds > 0).toBe(true);
  test.setTimeout(seconds * 1000 + 120000);
  const monitor = await watchShow(page);
  await openReady(page);
  await page.keyboard.press("Shift+J");
  const live = page.getByRole("dialog", { name: "Live", exact: true });
  const cue = async (args: object) => {
    const { id, error } = await run(page, "liveCue", args);
    expect(error).toBeUndefined();
    await expect
      .poll(
        async () => (await run<{ cue: { status: string } }>(page, "liveState", { id })).cue.status,
      )
      .toBe("done");
  };
  const clip = "test:akiyo.mp4";
  const set = async () => {
    for (const media of [clip, "test:pepper.png"]) {
      expect(await run(page, "liveBin", { action: "preload", media })).toMatchObject({
        state: "ready",
      });
      await cue({
        action: "media",
        media,
        transition: 0,
        ...(media === clip ? { in: 0, out: 1, loop: true } : {}),
      });
      await cue({
        action: "look",
        filters: [{ name: "Posterize", options: { levels: 4 } }, { name: "Invert" }],
      });
      await cue({
        action: "parameter",
        index: 0,
        option: "levels",
        target: 12,
        beats: 1,
        when: "nextBeat",
      });
      // The agent goes quiet while the app lands the ramp.
      await expect
        .poll(() => run(page, "liveState"))
        .toMatchObject({ program: { filters: [{ options: { levels: 12 } }, {}] } });
      const state = await run<{ resources: { decoders: number }; output: { ready: boolean } }>(
        page,
        "liveState",
      );
      expect(state.output.ready).toBe(true);
      expect(state.resources.decoders).toBeLessThanOrEqual(3);
      if (media === clip) {
        const picture = live.getByRole("img", { name: "Audience preview" });
        const first = await canvasPixels(picture);
        await expect.poll(() => canvasPixels(picture)).not.toBe(first);
      }
    }
    await cue({ action: "look", preset: "Amber Terminal" });
    await cue({ action: "look", deck: "B", filters: [{ name: "Invert" }] });
    await cue({ action: "fader", value: 0.5, effect: { type: "bayer" } });
    await expect
      .poll(() => run(page, "liveState"))
      .toMatchObject({ decks: { onAir: "mix", B: { ready: true } } });
    await cue({ action: "fader", value: 0, when: "nextBeat" });
  };
  try {
    await cue({ action: "tempo", bpm: 180 });
    await set();
    const base = await monitor.sample();
    expect(base.videoSources).toBeGreaterThan(0);
    expect(base.textures).toBeGreaterThan(0);
    const start = Date.now();
    const samples = [base];
    let rounds = 0,
      sampled = start;
    do {
      await set();
      rounds++;
      if (
        samples.length < listenerWindow ||
        Date.now() - sampled >= Math.min(30000, seconds * 500) ||
        Date.now() - start >= seconds * 1000
      ) {
        samples.push(await monitor.sample());
        checkGrowth(samples);
        sampled = Date.now();
      }
    } while (samples.length < listenerWindow || Date.now() - start < seconds * 1000);
    await info.attach("Live resource samples", {
      body: JSON.stringify({ samples, rounds }),
      contentType: "application/json",
    });
    await live.getByRole("button", { name: "End show" }).click();
    await expect.poll(() => page.workers().length).toBeLessThan(base.workers);
    expect((await monitor.sampleMedia()).videoSources).toBeLessThan(base.videoSources);
  } finally {
    await monitor.close();
  }
});

// This function also runs in a dedicated worker. Wait for the loss event
// before requesting restoration, just as a real driver reset would.
async function contextEvent(restore: boolean) {
  const realm = globalThis as unknown as {
    __glDiag?: { getContext: () => WebGL2RenderingContext | undefined };
    lostGL?: WEBGL_lose_context;
  };
  const gl = realm.__glDiag?.getContext();
  if (!gl) return false;
  const extension = restore ? realm.lostGL : gl.getExtension("WEBGL_lose_context");
  if (!extension) throw new Error("WEBGL_lose_context unavailable");
  const event = restore ? "webglcontextrestored" : "webglcontextlost";
  const canvas: EventTarget = gl.canvas;
  const done = new Promise<void>((resolve) =>
    canvas.addEventListener(event, () => resolve(), { once: true }),
  );
  if (restore) extension.restoreContext();
  else {
    realm.lostGL = extension;
    extension.loseContext();
  }
  await done;
  return true;
}

type ContextTarget = {
  evaluate(fn: typeof contextEvent, restore: boolean): Promise<boolean>;
};
for (const renderer of ["page", "worker"]) {
  test(`editor and Live keep good pixels across ${renderer} context loss`, async ({ page }) => {
    test.slow();
    if (renderer === "page")
      await page.addInitScript(() => {
        Reflect.deleteProperty(window, "OffscreenCanvas");
      });
    await openReady(page);
    // This test loses and restores a WebGL context. Both filters can
    // otherwise run entirely on WebGPU without creating that context.
    await runCommand(page, "WebGPU acceleration");
    await expectCommandValue(page, "Settings", "WebGPU acceleration", "Off");
    expect(await run(page, "setChain", { filters: [{ name: "Invert" }] })).toMatchObject({
      rendered: true,
    });
    const before = await canvasPixels(result(page));
    const editors: ContextTarget[] = renderer === "worker" ? page.workers() : [page];
    const lost = await Promise.all(editors.map((w) => w.evaluate(contextEvent, false)));
    expect(lost).toContain(true);
    const changed = run(page, "setChain", {
      filters: [{ name: "Posterize", options: { levels: 4 } }],
    });
    await expectSteps(page, ["Posterize"]);
    expect(await canvasPixels(result(page))).toBe(before);
    for (const [i, worker] of editors.entries())
      if (lost[i]) await worker.evaluate(contextEvent, true);
    expect(await changed).toMatchObject({ rendered: true });
    await expect.poll(() => canvasPixels(result(page))).not.toBe(before);

    const ready = renderer === "worker" ? page.waitForEvent("worker") : page;
    const { id } = await run(page, "liveCue", {
      action: "look",
      filters: [{ name: "Invert" }],
      transition: 0,
    });
    const surface: ContextTarget = await ready;
    await expect
      .poll(() => run(page, "liveState", { id }))
      .toMatchObject({ cue: { status: "done" } });
    const picture = async () => (await run(page, "liveState", { picture: true })).picture;
    const good = await picture();
    expect(good).toMatch(/^data:image\/jpeg/);
    expect(await surface.evaluate(contextEvent, false)).toBe(true);
    await expect
      .poll(async () => (await run(page, "liveState")).warning, { intervals: [50] })
      .toContain("Recovering");
    expect(await picture()).toEqual(good);
    expect(await surface.evaluate(contextEvent, true)).toBe(true);
    await expect
      .poll(() => run(page, "liveState"))
      .toMatchObject({ warning: "", output: { ready: true } });
    expect(await picture()).toEqual(good);
  });
}

test("Live replaces a silent worker and reports a slow step until recovery", async ({ page }) => {
  await page.addInitScript(() => {
    const post = Worker.prototype.postMessage;
    let drop = true;
    const watched = new WeakSet<Worker>();
    let bypassed = false,
      retried = false;
    const probe = { slow: true, afterRetry: false };
    Object.assign(window, { probe });
    Worker.prototype.postMessage = function (message, transfer) {
      if (message.monitor) {
        if (drop) {
          drop = false;
          return;
        }
        if (!watched.has(this)) {
          watched.add(this);
          // Worker listeners run in registration order. Wrap the installed
          // handler so even a synchronous read sees the injected duration.
          const receive = this.onmessage!;
          this.onmessage = function (event) {
            const times = event.data.result?.stepTimes;
            if (times) {
              for (const step of times) step.ms = step.name === "Invert" && probe.slow ? 120 : 1;
              if (times[0]?.name === "Posterize") {
                bypassed = true;
                if (retried) probe.afterRetry = true;
              } else if (bypassed && times[0]?.name === "Invert") retried = true;
            }
            receive.call(this, event);
          };
        }
      }
      return Reflect.apply(post, this, [message, transfer]);
    };
  });
  test.slow();
  await openReady(page);
  const posterize = { name: "Posterize", options: { levels: 4 } };
  expect(await run(page, "newCanvas", { width: 32, height: 24, color: "#389bdc" })).toEqual({
    width: 32,
    height: 24,
  });
  expect(await run(page, "setChain", { filters: [posterize] })).toMatchObject({ rendered: true });
  await page.keyboard.press("Shift+J");
  const live = page.getByRole("dialog", { name: "Live", exact: true });
  const workerReady = page.waitForEvent("worker");
  const opened = page.waitForEvent("popup");
  await live.getByRole("tab", { name: "Setup", exact: true }).click();
  await live.getByRole("button", { name: "Open output", exact: true }).click();
  const audience = await opened;
  const picture = audience.locator("canvas");
  await expectDrawn(picture);
  // Record every change on the actual output. Polling pixels could miss a
  // single inverted frame when a retry is still over budget.
  await picture.evaluate((canvas: HTMLCanvasElement) => {
    const ctx = canvas.getContext("2d")!;
    const changes: string[] = [];
    const record = () => {
      const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const color = data.every((v, i) => v === data[i % 4]) ? data.slice(0, 4).join(",") : "mixed";
      if (color !== changes.at(-1)) changes.push(color);
    };
    record();
    const draw = ctx.drawImage;
    ctx.drawImage = function (...args: unknown[]) {
      Reflect.apply(draw, ctx, args);
      record();
    };
    Object.assign(window, { changes });
  });
  const changes = () =>
    audience.evaluate(() => (window as unknown as { changes: string[] }).changes);
  // Four levels quantize channels to multiples of 85.
  const plain = "85,170,255,255",
    inverted = "170,85,0,255";
  expect(await changes()).toEqual([plain]);
  const { id } = await run(page, "liveCue", {
    action: "look",
    filters: [{ name: "Invert" }, posterize],
    transition: 0,
  });
  const worker = await workerReady;
  await expect.poll(() => page.workers().includes(worker)).toBe(false);
  await expect(live).toContainText("Skipped to keep up · Invert");
  await expect
    .poll(() => run(page, "liveState", { id }))
    .toMatchObject({
      cue: { status: "done" },
      skipped: [{ name: "Invert" }],
      filters: ["Posterize"],
    });
  await expect.poll(changes).toEqual([plain, inverted, plain]);
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as unknown as { probe: { afterRetry: boolean } }).probe.afterRetry,
      ),
    )
    .toBe(true);
  expect(await changes()).toEqual([plain, inverted, plain]);
  await page.evaluate(() => {
    (window as unknown as { probe: { slow: boolean } }).probe.slow = false;
  });
  await expect
    .poll(() => run(page, "liveState"), { timeout: 25000 })
    .toMatchObject({ skipped: [], filters: ["Invert", "Posterize"] });
  await expect(live).not.toContainText("Skipped to keep up");
  await expect.poll(changes).toEqual([plain, inverted, plain, inverted]);
  await live.getByRole("button", { name: "End show" }).click();
  await expect.poll(() => audience.isClosed()).toBe(true);
});

test("AI VJ rehearses and runs a silent passage with only public tools", async ({ page }) => {
  await openApp(page);
  await expect
    .poll(() =>
      page.evaluate(async () =>
        (await document.modelContext?.getTools?.())?.some((t) => t.name === "ditherer.livePassage"),
      ),
    )
    .toBe(true);
  const state = (args = {}) => run(page, "liveState", args);
  const before = await run(page, "getCurrentChain");
  const bin = await run<{ media: { id: string }[]; presets: string[] }>(page, "liveBin", {
    action: "list",
  });
  expect(bin.presets.length).toBeGreaterThan(0);
  const media = bin.media.find((item) => item.id.endsWith("akiyo.mp4"))!.id;
  const look = { action: "look", filters: [{ name: "Posterize", options: { levels: 4 } }] };
  const alternate = { action: "look", filters: [{ name: "Invert" }] };
  const rehearsal = await state({ picture: true, preview: alternate });
  expect(rehearsal.picture).toMatch(/^data:image\/jpeg/);
  expect(rehearsal.preview).toMatch(/^data:image\/jpeg/);
  expect(rehearsal.preview).not.toBe(rehearsal.picture);
  expect(await run(page, "liveBin", { action: "preload", media })).toMatchObject({
    state: "ready",
  });
  await expect
    .poll(async () => (await state({ preview: { action: "media", media } })).preview)
    .toMatch(/^data:image\/jpeg/);
  expect(await state({ picture: true })).toMatchObject({
    picture: rehearsal.picture,
    program: null,
  });
  const passage = {
    key: "first",
    cues: [
      { action: "tempo", bpm: 180 },
      { action: "downbeat" },
      look,
      { action: "lfo", shape: "sine", signal: "bass", depth: 0.7, beats: 4, phase: 0 },
      { action: "mapping", operation: "add", index: 0, option: "levels", signal: "bass" },
      { action: "media", media, when: "nextBar", transition: 0 },
      {
        action: "parameter",
        index: 0,
        option: "levels",
        target: 10,
        beats: 2,
        when: "inBars",
        bars: 2,
      },
      { action: "play", mode: "rotate", pool: [look, alternate], every: 1 },
    ],
  };
  const receipt = await run<{ ids: number[] }>(page, "livePassage", passage);
  expect(receipt.ids).toHaveLength(passage.cues.length);
  expect(await run(page, "livePassage", passage)).toEqual(receipt);
  // No more commands. The clip, ramp and automatic look must all land.
  await expect
    .poll(() => state({ id: receipt.ids[6] }), { timeout: 20000 })
    .toMatchObject({
      queue: [],
      cue: { status: "done" },
      signals: { bass: { mode: "lfo", driver: "agent" } },
      program: { media, filters: [{ name: "Invert" }], since: { driver: "agent" } },
      automatic: { mode: "rotate", driver: "agent" },
      energy: expect.arrayContaining([expect.objectContaining({ bass: expect.any(Number) })]),
    });
  expect(await run(page, "liveCue", { action: "play", mode: "hold" })).toMatchObject({
    status: "done",
  });
  expect((await run(page, "getCurrentChain")).chain).toEqual(before.chain);
});

test("a shader rehearses automatically and errors leave the show alone", async ({ page }) => {
  await openReady(page);
  await page.keyboard.press("Shift+J");
  await run(page, "liveBin", { action: "list" });
  const look = (shader: string) => ({
    action: "look",
    filters: [{ name: "Custom shader", options: { shader } }],
  });
  const state = (args = {}) => run(page, "liveState", args);
  const good = "vec3 shade(vec2 p) { return vec3(0.2,0.5,0.7); }";

  expect((await state({ preview: look(good) })).preview).toMatch(/^data:image\/jpeg/);
  expect((await state()).program).toBeNull();
  const { id } = await run(page, "liveCue", look(good));
  await expect.poll(() => state({ id })).toMatchObject({ program: { since: { id } } });
  const bad = "vec3 shade(vec2 p) {\n return missingName;\n}";

  await expect.poll(async () => (await state({ preview: look(bad) })).error).toMatch(/Line 2/);
  expect((await state()).program).toMatchObject({ since: { id } });
});

test("an agent stages two decks and mixes on a beat through public tools", async ({ page }) => {
  await openReady(page);
  const send = (args: object) => run(page, "liveCue", args);
  const state = (args = {}) => run(page, "liveState", args);
  expect(await send({ action: "fader", value: 1.2 })).toHaveProperty("error");
  expect(
    await run(page, "livePassage", {
      key: "stage",
      cues: [
        {
          action: "look",
          deck: "A",
          filters: [{ name: "Posterize", options: { levels: 4 } }],
          transition: 0,
        },
        { action: "look", deck: "B", filters: [{ name: "Invert" }] },
      ],
    }),
  ).toMatchObject({ ids: [1, 2] });
  await expect
    .poll(() => state())
    .toMatchObject({
      decks: {
        onAir: "A",
        A: { ready: true, filters: ["Posterize"] },
        B: { ready: true, filters: ["Invert"] },
      },
    });
  const a = await state({ deck: "A", picture: true }),
    b = await state({ deck: "B", picture: true });
  expect(a.picture).toMatch(/^data:image/);
  expect(b.picture).toMatch(/^data:image/);
  expect(b.picture).not.toBe(a.picture);
  expect((await state({ picture: true })).picture).toBe(a.picture);
  expect(
    await send({
      action: "fader",
      value: 1,
      when: "nextBeat",
      beats: 4,
      effect: { type: "wipe", angle: 45, softness: 0.2 },
    }),
  ).toMatchObject({ status: "pending" });
  await expect.poll(() => state()).toMatchObject({ decks: { onAir: "mix", effect: "wipe" } });
  await expect.poll(() => state()).toMatchObject({ decks: { onAir: "B", value: 1 }, warning: "" });
  await expect.poll(async () => (await state({ picture: true })).picture).toBe(b.picture);
});

test("the agent checks and runs timed sections through public tools and leaves personal storage alone", async ({
  page,
}) => {
  await openReady(page);
  const list = (args: object) => run(page, "liveSetlist", args);
  const storage = () => page.evaluate(() => localStorage.getItem("ditherer.live.sections"));
  const before = await storage();
  const sections = [
    { name: "Start", bpm: 180, bars: 2, cues: [{ action: "pad", pad: 1 }] },
    {
      name: "Finish",
      bpm: 120,
      transition: 0,
      cues: [{ action: "look", filters: [{ name: "Invert" }] }],
    },
  ];
  expect(await list({ action: "replace", sections })).toMatchObject({
    issues: [expect.stringContaining("Empty pad")],
  });
  expect(await list({ action: "next" })).toHaveProperty("error");
  await run(page, "liveBin", {
    action: "assign",
    pad: 1,
    content: { action: "look", preset: "Amber Terminal" },
  });
  expect(await list({ action: "check" })).toMatchObject({ issues: [] });
  const { ids } = (await list({ action: "jump", section: 1 })) as { ids: number[] };
  expect(ids).toHaveLength(5);
  await expect
    .poll(() => run(page, "liveState", { id: ids[1] }), { timeout: 15000 })
    .toMatchObject({ cue: { status: "done" } });
  await expect
    .poll(() => run(page, "liveState", { id: ids[4] }), { timeout: 15000 })
    .toMatchObject({
      cue: { status: "done" },
      filters: ["Invert"],
      clock: { bpm: 120 },
      setlist: { current: "Finish", temporary: true },
    });
  await list({ action: "previous", when: "inBars", bars: 4 });
  await page.keyboard.press("5");
  expect(await list({ action: "next" })).toHaveProperty("error");
  expect(await run(page, "liveState")).toMatchObject({ agent: "blocked", queue: [] });
  expect(await storage()).toEqual(before);
});

test("projection setup needs an output, validates the map and respects takeover", async ({
  page,
}) => {
  await openReady(page);
  const projection = (args: object) => run(page, "liveCue", args);
  const surfaces = [
    {
      source: "program",
      on: true,
      corners: [
        [0.1, 0.1],
        [1, 0],
        [1, 1],
        [0, 1],
      ],
      mask: [],
      edges: [0, 0, 0, 0],
      crop: [0, 0, 1, 1],
    },
  ];
  expect(await projection({ action: "checkProjection", surfaces })).toMatchObject({ valid: true });
  expect(await projection({ action: "projection", surfaces })).toHaveProperty("error");
  await page.keyboard.press("Shift+J");
  const opened = page.waitForEvent("popup");
  await page.getByRole("tab", { name: "Setup", exact: true }).click();
  await page.getByRole("button", { name: "Open output", exact: true }).click();
  const popup = await opened;
  expect(await projection({ action: "projection", surfaces })).toMatchObject({
    status: "done",
  });
  expect(await run(page, "liveState", { projection: true })).toMatchObject({
    projection: { surfaces, active: true, temporary: true },
  });
  await page.keyboard.press("5");
  expect(await projection({ action: "projection", surfaces: [] })).toHaveProperty("error");
  await popup.close();
});
