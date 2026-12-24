import { readFile } from "node:fs/promises";
import { unzipSync } from "fflate";
import { expect, type Page } from "@playwright/test";
import {
  brightness,
  canvasPixels,
  closeMenu,
  expectAccessible,
  openApp,
  original,
  playback,
  result,
  runCommand,
  setSlider,
  test,
  settledPixels,
} from "./app";

const openTools = async (page: Page) => {
  await page.getByRole("button", { name: "Paint and text", exact: true }).click();
  return page.getByRole("toolbar", { name: "Paint and text" });
};

const openLayers = (page: Page) =>
  page
    .getByRole("navigation", { name: "Panels" })
    .getByRole("button", { name: "Layers", exact: true })
    .click();

const stroke = async (
  page: Page,
  from: [number, number],
  to: [number, number],
  during?: () => Promise<void>,
) => {
  const box = (await page.locator("[data-draws]").boundingBox())!;
  const at = ([x, y]: [number, number]) => [box.x + box.width * x, box.y + box.height * y] as const;
  await page.mouse.move(...at(from));
  await page.mouse.down();
  await page.mouse.move(...at(to), { steps: 6 });
  await during?.();
  await page.mouse.up();
};

const layerNames = (page: Page) =>
  page.getByRole("list", { name: "Layers, from the top" }).getByRole("listitem");

test("paint shows through the filters, and each stroke is a step to undo", async ({ page }) => {
  await openApp(page);
  const pixels = () => canvasPixels(result(page));
  const blank = await pixels();
  const tools = await openTools(page);
  await openLayers(page);
  await stroke(page, [0.2, 0.7], [0.8, 0.8]);
  await expect(layerNames(page)).toHaveText(["Paint 1"]);
  await expect.poll(pixels).not.toBe(blank);
  const painted = await pixels();

  await tools.getByRole("button", { name: "Eraser" }).click();
  await stroke(page, [0.4, 0.6], [0.6, 0.9]);
  await expect.poll(pixels).not.toBe(painted);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(pixels).toBe(painted);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(pixels).toBe(blank);
});

test("text goes where the picture is clicked, and is written in the panel", async ({ page }) => {
  await openApp(page);
  const pixels = () => canvasPixels(result(page));
  const blank = await pixels();
  const tools = await openTools(page);
  await tools.getByRole("button", { name: "Text", exact: true }).click();
  await page.locator("[data-draws]").click();
  await expect(page.getByRole("textbox", { name: "Text", exact: true })).toBeFocused();
  await page.keyboard.type("Hello");
  await openLayers(page);
  await expect(layerNames(page)).toHaveText(["Hello"]);
  await expectAccessible(page, "paint and text");
  await expect.poll(pixels).not.toBe(blank);

  await page.getByRole("button", { name: "Hide Hello" }).click();
  await expect.poll(pixels).toBe(blank);
  await page.getByRole("button", { name: "Remove Hello" }).click();
  await expect(layerNames(page)).toHaveCount(0);

  await page.locator("[data-draws]").press("Escape");
  await expect(page.locator("[data-draws]")).toHaveCount(0);
  await expect(tools.getByRole("button")).toBeFocused();
});

test("paint stays through moving, scaling, and undo in the middle of a stroke", async ({
  page,
}) => {
  await openApp(page);
  const pixels = () => canvasPixels(result(page));
  const blank = await pixels();
  const tools = await openTools(page);
  await stroke(page, [0.5, 0.6], [0.8, 0.6]);
  await expect.poll(pixels).not.toBe(blank);
  const painted = await pixels();

  // To the left of where the moved layer begins.
  await tools.getByRole("button", { name: "Move" }).click();
  await stroke(page, [0.5, 0.5], [0.8, 0.5]);
  await expect.poll(pixels).not.toBe(painted);
  const moved = await settledPixels(page);
  await tools.getByRole("button", { name: "Brush", exact: true }).click();
  await stroke(page, [0.05, 0.9], [0.2, 0.9]);
  await expect.poll(pixels).not.toBe(moved);

  // The stroke in hand goes with the one that is undone.
  const undo = page.getByRole("button", { name: "Undo", exact: true });
  await stroke(page, [0.05, 0.3], [0.2, 0.3], () => page.keyboard.press("ControlOrMeta+z"));
  await expect.poll(pixels).toBe(moved);
  await expect(page.getByRole("button", { name: "Redo", exact: true })).toBeEnabled();

  await page.keyboard.press("Escape");
  await expect(page.locator("[data-draws]")).toHaveCount(0);
  const source = await canvasPixels(original(page));
  await runCommand(page, "Scaling", "Pixelated");
  await closeMenu(page);
  await runCommand(page, "Scaling", "Auto");
  await closeMenu(page);
  await expect.poll(() => canvasPixels(original(page))).toBe(source);
  await expect(undo).toBeEnabled();
});

test("Space pans while drawing, and a stroke shows before it is applied", async ({ page }) => {
  await openApp(page);
  await openTools(page);
  const frame = page.locator("[data-draws]");
  await stroke(page, [0.3, 0.6], [0.6, 0.6]);
  const before = (await frame.boundingBox())!;
  await page.keyboard.down("Space");
  await stroke(page, [0.5, 0.5], [0.7, 0.5]);
  await page.keyboard.up("Space");
  await expect.poll(async () => (await frame.boundingBox())!.x).toBeGreaterThan(before.x + 30);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  // Only the first stroke was there to undo.
  await expect(page.getByRole("button", { name: "Undo", exact: true })).toBeDisabled();
});

test("paint that is not applied yet shows until it is, also zoomed far in", async ({ page }) => {
  await openApp(page);
  await runCommand(page, "Apply automatically");
  await closeMenu(page);
  await openTools(page);
  await stroke(page, [0.3, 0.6], [0.6, 0.6]);
  const pending = page.locator("[data-pending]");
  await expect(pending).toBeVisible();
  const showOriginal = page.getByRole("button", { name: "Show original" });
  await showOriginal.click();
  await expect(pending).toHaveCount(0);
  await showOriginal.click();
  await expect(pending).toBeVisible();
  const zoomIn = page.getByRole("button", { name: "Zoom in" });
  for (let step = 0; step < 12; step += 1) await zoomIn.click();
  await stroke(page, [0.5, 0.5], [0.501, 0.501]);
  expect(
    await pending.evaluate((canvas: HTMLCanvasElement) => Math.max(canvas.width, canvas.height)),
  ).toBeLessThanOrEqual(2048);
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(pending).toHaveCount(0);
});

test("Bling it moves on the picture, and its export loops without a seam", async ({ page }) => {
  await openApp(page);
  const pixels = () => canvasPixels(result(page));
  const blank = await pixels();
  const tools = await openTools(page);
  await tools.getByRole("button", { name: "Stickers" }).click();
  await page.getByRole("button", { name: "Bling it", exact: true }).click();
  await openLayers(page);
  await expect(layerNames(page)).toHaveText(["Bling"]);
  await expect.poll(pixels).not.toBe(blank);
  const first = await pixels();
  await expect.poll(pixels).not.toBe(first);
  await expectAccessible(page, "stickers");
  // Again gives another, in place of the last.
  await page.getByRole("button", { name: "Bling it", exact: true }).click();
  await expect(layerNames(page)).toHaveText(["Bling"]);

  await page.getByRole("button", { name: "Export", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Export", exact: true });
  await dialog.getByRole("radio", { name: "Image sequence", exact: true }).check();
  await dialog.getByRole("button", { name: "Render", exact: true }).click();
  await expect(dialog.getByText(/^Image sequence ready/)).toBeVisible({ timeout: 60_000 });
  const downloadEvent = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  const files = unzipSync(await readFile(await (await downloadEvent).path()));
  const frames = Object.keys(files)
    .filter((name) => name.endsWith(".png"))
    .sort()
    .map((name) => Buffer.from(files[name]).toString("base64"));
  // Ten a second, and a loop of one second.
  expect(frames).toHaveLength(30);
  expect(new Set(frames.slice(0, 10)).size).toBe(10);
  expect(frames.slice(10, 20)).toEqual(frames.slice(0, 10));
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Remove Bling" }).click();
  await expect.poll(pixels).toBe(blank);
});

test("what is painted after Bling it stays when it is pressed again", async ({ page }) => {
  await openApp(page);
  const tools = await openTools(page);
  await tools.getByRole("button", { name: "Stickers", exact: true }).click();
  const bling = page.getByRole("button", { name: "Bling it", exact: true });
  await bling.click();
  await openLayers(page);
  await expect(layerNames(page)).toHaveText(["Bling"]);
  await tools.getByRole("button", { name: "Brush", exact: true }).click();
  await stroke(page, [0.5, 0.5], [0.7, 0.5]);
  const both = await layerNames(page).allTextContents();
  expect(both).toHaveLength(2);
  await tools.getByRole("button", { name: "Stickers", exact: true }).click();
  await bling.click();
  await expect(layerNames(page)).toHaveText(both);
});

test("a video is exported with its paint", async ({ page }) => {
  test.slow();
  await openApp(page, "video:akiyo.mp4");
  await playback(page).getByRole("button", { name: "Pause", exact: true }).click();
  const greenOnStage = () =>
    result(page).evaluate((canvas: HTMLCanvasElement) => {
      const { data } = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
      return data.reduce((sum, value, i) => sum + (i % 4 === 1 ? value : 0), 0) / (data.length / 4);
    });
  const bare = await greenOnStage();
  const tools = await openTools(page);
  await tools.getByRole("button", { name: /^Color/ }).click();
  await page.getByRole("textbox", { name: "Color hex" }).fill("#00ff00");
  await page.keyboard.press("Escape");
  await tools.getByRole("button", { name: "Brush settings" }).click();
  await page.getByRole("slider", { name: "Brush size" }).press("End");
  await page.keyboard.press("Escape");
  // From beside the toolbar.
  for (const y of [0.1, 0.35, 0.6, 0.85]) await stroke(page, [0.06, y], [1, y]);
  // Nearly all of the picture is painted over.
  await expect.poll(greenOnStage).toBeGreaterThan(bare + 40);
  const painted = await greenOnStage();

  await page.getByRole("button", { name: "Export", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Export", exact: true });
  await dialog.getByRole("radio", { name: "Image sequence", exact: true }).check();
  await dialog.getByRole("button", { name: "Advanced settings" }).click();
  await dialog.getByRole("switch", { name: "Match source frame rate" }).click();
  await setSlider(dialog.getByRole("slider", { name: "Frame rate" }), 1);
  await dialog.getByRole("button", { name: "Render", exact: true }).click();
  await expect(dialog.getByText(/^Image sequence ready/)).toBeVisible({ timeout: 60_000 });
  const downloadEvent = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  const files = unzipSync(await readFile(await (await downloadEvent).path()));
  const levels = await brightness(
    page,
    Object.keys(files)
      .filter((name) => name.endsWith(".png"))
      .map((name) => files[name]),
  );
  expect(levels.length).toBeGreaterThan(5);
  for (const level of levels) expect(Math.abs(level - painted)).toBeLessThan(15);
});
