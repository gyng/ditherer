import { expect } from "@playwright/test";
import { encodeShareState } from "../../src/utils/shareState";
import { readFile } from "node:fs/promises";
import { unzipSync } from "fflate";
import {
  openApp,
  expectSteps,
  test,
  runCommand,
  expectDrawn,
  choose,
  canvasPixels,
  closeMenu,
  expectNoSidewaysScroll,
  expectAccessible,
  addButton,
  pickFilter,
  playback,
  step,
  settledPixels,
  setSlider,
} from "./app";

test("explore, compare and capture settings without losing the original", async ({ page }) => {
  await openApp(page);
  await addButton(page).click();
  await pickFilter(page, "Palette Optimizer");
  await runCommand(page, "Explore filters");
  const dialog = page.getByRole("dialog", { name: "Explore filters" });
  await expect(dialog.locator("canvas")).toHaveCount(9);
  await expectDrawn(dialog.locator("canvas").last());
  await dialog.getByRole("button", { name: "Variation 2" }).click();
  await dialog.getByRole("button", { name: "Vary selection" }).click();
  await choose(dialog, "Mode", "Compare a setting");
  await expectDrawn(dialog.locator("canvas").first());
  await choose(dialog, "Mode", "A/B snapshots");
  await dialog.getByRole("button", { name: "Capture A" }).click();
  await expectDrawn(dialog.locator("canvas").first());
  await page.keyboard.press("Escape");
  await runCommand(page, "Explore filters");
  await choose(dialog, "Mode", "A/B snapshots");
  await expect(dialog.getByRole("button", { name: "A", exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Apply", exact: true }).click();
  await settledPixels(page);
});
test("pattern sheets and palette counts are readable on a narrow screen", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await openApp(page);
  await runCommand(page, "Palette inspector");
  await expect(page.getByText(/visible pixels/)).toBeVisible();
  await page.keyboard.press("Escape");
  await runCommand(page, "Counted pattern");
  const ready = page.getByRole("button", { name: "Download printable chart" });
  await expect(ready).toBeEnabled();
  await expectAccessible(page, "pattern export");
  await expectNoSidewaysScroll(page, "pattern");
  const pending = page.waitForEvent("download");
  await ready.click();
  const html = await readFile(await (await pending).path(), "utf8");
  expect(html).toContain("Sheet 2");
  expect(html).toContain("Columns 41");
});
test("silent ping-pong export returns along the same frames", async ({ page }) => {
  test.setTimeout(90000);
  await openApp(page, "video:akiyo.mp4");
  await page.getByRole("button", { name: "Export", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Export", exact: true });
  await dialog.getByRole("radio", { name: "Image sequence", exact: true }).check();
  await dialog.getByRole("button", { name: "Advanced settings" }).click();
  await choose(dialog, "Loop seam", "Ping-pong");
  await dialog.getByRole("switch", { name: "Match source frame rate" }).click();
  await setSlider(dialog.getByRole("slider", { name: "Frame rate" }), 2);
  await dialog.getByRole("button", { name: "Render", exact: true }).click();
  await expect(dialog.getByText(/^Image sequence ready/)).toBeVisible({ timeout: 60000 });
  const pending = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  const files = Object.values(unzipSync(await readFile(await (await pending).path())));
  expect(files.length).toBeGreaterThan(3);
  expect(Buffer.compare(files[1], files[files.length - 1])).toBe(0);
});
test("Mixer offers manual macros", async ({ page }) => {
  await openApp(page);
  await page.getByRole("button", { name: "Mixer", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Mixer", exact: true });
  await dialog.getByRole("button", { name: "Macros", exact: true }).click();
  const slider = dialog.getByRole("slider", { name: "Macro 1", exact: true });
  await setSlider(slider, 50);
  await expect(slider).toHaveAttribute("aria-valuenow", "50");
});
test("Live releases held macros without changing the mixer", async ({ page }) => {
  await openApp(page);
  await page.keyboard.press("Shift+J");
  const live = page.getByRole("dialog", { name: "Live" });
  await live.getByRole("tab", { name: "Sound", exact: true }).click();
  await live.getByRole("button", { name: "Macros", exact: true }).click();
  const slider = live.getByRole("slider", { name: "Macro 2", exact: true });
  await setSlider(slider, 70);
  await expect(slider).toHaveAttribute("aria-valuenow", "70");
  await live.getByRole("button", { name: "Release macros" }).click();
  await expect(slider).toHaveAttribute("aria-valuenow", "0");
});
test("vary a range on a small phone and undo the edit", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 680 });
  await openApp(page);
  await addButton(page).click();
  await pickFilter(page, "Brightness/Contrast");
  const before = await settledPixels(page);
  await runCommand(page, "Explore filters");
  const dialog = page.getByRole("dialog", { name: "Explore filters" });
  await expectDrawn(dialog.locator("canvas").first());
  await expectAccessible(page, "explore");
  await expectNoSidewaysScroll(page, "explore");

  await dialog.getByRole("button", { name: "Variation 3" }).click();
  await dialog.getByRole("button", { name: "Apply", exact: true }).click();
  await expect.poll(() => settledPixels(page)).not.toBe(before);
  await runCommand(page, "Undo");
  await expect.poll(() => settledPixels(page)).toBe(before);
});

test("custom palette costs and a placement limit survive a fresh filter link", async ({
  page,
  browser,
}) => {
  await openApp(page);
  await addButton(page).click();
  await pickFilter(page, "Palette Optimizer");
  await choose(page, "Mode", "Custom");
  await page.getByRole("textbox", { name: "Inks", exact: true }).fill("000000 ff0000");
  await page.getByRole("textbox", { name: "Costs", exact: true }).fill("ff0000=2");
  await setSlider(page.getByRole("slider", { name: "Budget", exact: true }), 40);
  await settledPixels(page);
  await runCommand(page, "Palette inspector");
  await expect(page.getByText(/^\d+ colors ·/)).toContainText(/^[1-3] colors/);
  await page.keyboard.press("Escape");
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await runCommand(page, "Copy link to filters");
  const url = await page.evaluate(() => navigator.clipboard.readText());
  const fresh = await browser.newPage();
  try {
    await fresh.goto(url);
    await step(fresh, "Palette Optimizer").click();
    await expect(fresh.getByRole("textbox", { name: "Costs", exact: true })).toHaveValue(
      "ff0000=2",
    );
    await expect(fresh.getByRole("slider", { name: "Budget", exact: true })).toHaveAttribute(
      "aria-valuenow",
      "40",
    );
  } finally {
    await fresh.close();
  }
});

test("former standalone modes still load in a clean tab with archives hidden", async ({ page }) => {
  const chain = [
    { n: "Tile Palette Restriction", o: { tile: 6, colors: 3 } },
    { n: "Orphan Pixel Cleanup", o: { minimum: 4 } },
    { n: "Motion Brush", o: { retention: 92 } },
  ];
  await page.goto(
    "/?testMedia=image:pepper.png#!" + encodeShareState(JSON.stringify({ v: 2, chain })),
  );
  await expectSteps(
    page,
    chain.map((c) => c.n),
  );
  await settledPixels(page);
  await step(page, "Motion Brush").click();
  await expect(page.getByRole("slider", { name: "Retention", exact: true })).toHaveAttribute(
    "aria-valuenow",
    "92",
  );
});

test("full-size Explore matches the editor after grayscale and gamma changes", async ({ page }) => {
  await openApp(page);
  await runCommand(page, "Grayscale");
  await closeMenu(page);
  for (const gamma of [true, false]) {
    if (!gamma) {
      await runCommand(page, "Gamma-correct");
      await closeMenu(page);
    }
    const before = await settledPixels(page);
    await runCommand(page, "Explore filters");
    const dialog = page.getByRole("dialog", { name: "Explore filters" });
    await dialog.getByRole("button", { name: "Full size" }).click();
    const full = dialog.locator("canvas");
    await expectDrawn(full);
    expect((await canvasPixels(full)) === before).toBe(true);
    await page.keyboard.press("Escape");
  }
});

test("mapping a Display P3 PNG changes the original and can be undone", async ({ page }) => {
  await openApp(page);
  const png = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 32;
    c.height = 32;
    const ctx = c.getContext("2d", { colorSpace: "display-p3" })!;
    ctx.fillStyle = "color(display-p3 1 0 0)";
    ctx.fillRect(0, 0, 32, 32);
    return c.toDataURL().split(",")[1];
  });
  await page
    .getByLabel("Image, video or project file")
    .setInputFiles({ name: "p3.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
  const green = () =>
    page
      .locator('canvas[aria-label="Original"]')
      .evaluate((c: HTMLCanvasElement) => c.getContext("2d")!.getImageData(0, 0, 1, 1).data[1]);
  await expect(page.locator("#source")).toContainText("p3.png");
  await expect.poll(green).toBe(0);
  await runCommand(page, "Map wide gamut to sRGB");
  await expect.poll(green).toBeGreaterThan(20);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(green).toBe(0);
});

test("precision is enabled for new adjustments and preserved separately from old links", async ({
  page,
  browser,
}) => {
  const old = encodeShareState(
    JSON.stringify({ v: 2, chain: [{ n: "Brightness/Contrast" }, { n: "Invert" }] }),
  );
  await page.goto("/?testMedia=image:pepper.png#!" + old);
  await expect(page.getByRole("switch", { name: "High precision", exact: true })).not.toBeChecked();
  await addButton(page).click();
  await pickFilter(page, "Brightness/Contrast");
  await expect(page.getByRole("switch", { name: "High precision", exact: true })).toBeChecked();
  await addButton(page).click();
  await pickFilter(page, "Grayscale");
  await settledPixels(page);
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await runCommand(page, "Copy link to filters");
  const url = await page.evaluate(() => navigator.clipboard.readText());
  const fresh = await browser.newPage();
  try {
    await fresh.goto(url);
    await settledPixels(fresh);
    await step(fresh, "Brightness/Contrast").last().click();
    await expect(fresh.getByRole("switch", { name: "High precision", exact: true })).toBeChecked();
  } finally {
    await fresh.close();
  }
});

test("pausing on the last displayed timestamp still prepares a full comparison", async ({
  page,
}) => {
  await openApp(page, "video:akiyo.mp4");
  const bar = playback(page);
  const pause = bar.getByRole("button", { name: "Pause", exact: true });
  await expect(pause).toBeVisible();
  // Model a coarse playback clock. A new frame can carry the same
  // timestamp as the previous one, including the final pause event.
  await page.evaluate(() => {
    const descriptor = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "currentTime")!;
    Object.defineProperty(HTMLMediaElement.prototype, "currentTime", {
      ...descriptor,
      get: () => 0.25,
    });
  });
  await expect(bar.getByRole("slider", { name: "Position" })).toHaveAttribute(
    "aria-valuenow",
    "0.25",
  );
  await settledPixels(page);
  await pause.click();
  await expect(bar.getByRole("button", { name: "Play", exact: true })).toBeVisible();
  await step(page, "Floyd-Steinberg").hover();
  await page.keyboard.down("q");
  const comparison = page.getByRole("group", { name: "Compare Floyd-Steinberg" });
  await expectDrawn(comparison.locator("canvas").last());
  await page.keyboard.up("q");
});

test("hold Q to compare the first step with its grayscale input and release to return", async ({
  page,
}) => {
  await openApp(page);
  await page.getByRole("button", { name: "Clear chain" }).click();
  await runCommand(page, "Grayscale");
  await addButton(page).click();
  await pickFilter(page, "Invert");
  await settledPixels(page);
  await step(page, "Invert").hover();
  await page.keyboard.down("q");
  const comparison = page.getByRole("group", { name: "Compare Invert" });
  await expectDrawn(comparison.locator("canvas").first());
  await expectDrawn(comparison.locator("canvas").last());
  const isGray = await comparison
    .locator("canvas")
    .first()
    .evaluate((c: HTMLCanvasElement) => {
      const pixels = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i] !== pixels[i + 1] || pixels[i] !== pixels[i + 2]) return false;
      }
      return true;
    });
  expect(isGray).toBe(true);
  await page.keyboard.up("q");
  await expect(comparison).toHaveCount(0);
});
test("match a reference and proof a palette before saving", async ({ page }) => {
  await openApp(page);
  await addButton(page).click();
  await pickFilter(page, "Curves");
  await choose(page, "Channel", "Match reference image");
  const before = await settledPixels(page);
  const sample = await page.evaluate(() => {
    const c = document.createElement("canvas");
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "#fc2040";
    ctx.fillRect(0, 0, c.width, c.height);
    return c.toDataURL().split(",")[1];
  });
  await page.getByLabel("Reference image", { exact: true }).setInputFiles({
    name: "sample.png",
    mimeType: "image/png",
    buffer: Buffer.from(sample, "base64"),
  });
  await expect(page.getByText("Replace reference", { exact: true })).toBeVisible();
  expect(await settledPixels(page)).not.toBe(before);
  await runCommand(page, "Palette inspector");
  const dialog = page.getByRole("dialog", { name: "Palette inspector" });
  await choose(dialog, "Check against", "CGA");
  await choose(dialog, "Soft proof", "Uncoated · 22% gain");
  await expectDrawn(dialog.getByLabel("Soft proof preview"));
  const download = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Save palette PNG" }).click();
  expect((await download).suggestedFilename()).toBe("palette.png");
});
