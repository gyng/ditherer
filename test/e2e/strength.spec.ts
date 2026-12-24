import { readFile } from "node:fs/promises";
import { unzipSync } from "fflate";
import { expect, type Page } from "@playwright/test";
import {
  canvasPixels,
  choose,
  openApp,
  openReplace,
  original,
  pickFilter,
  playback,
  result,
  setSlider,
  stepSettings,
  test,
} from "./app";

const openStrength = async (page: Page) => {
  await openReplace(page, "Floyd-Steinberg");
  await pickFilter(page, "Invert");
  const settings = stepSettings(page, "Invert");
  await settings.getByRole("button", { name: /^Strength and mask/ }).click();
  return settings;
};

const setStrength = async (page: Page, value: number) => {
  const field = stepSettings(page, "Invert").getByRole("spinbutton", { name: "Strength value" });
  await field.fill(String(value));
  await field.press("Enter");
};

test("strength and a mask decide how much of a filter shows, and where", async ({ page }) => {
  await openApp(page);
  const settings = await openStrength(page);
  const before = await canvasPixels(original(page));
  await setStrength(page, 0);
  await expect.poll(() => canvasPixels(result(page))).toBe(before);

  await setStrength(page, 100);
  await choose(settings, "Apply to", "Dark parts");
  // Nothing is darker than black, so with a hard edge the picture is left alone.
  await setSlider(settings.getByRole("slider", { name: "Soft edge" }), 0);
  await setSlider(settings.getByRole("slider", { name: "Up to brightness" }), 100);
  await expect.poll(() => canvasPixels(result(page))).not.toBe(before);
  await settings.getByRole("button", { name: /^Strength and mask/ }).click();
  await expect(settings.getByRole("button", { name: /Dark parts$/ })).toBeVisible();
});

const brightness = (page: Page, files: Uint8Array[]) =>
  page.evaluate(
    (files) =>
      Promise.all(
        files.map(async (file) => {
          const bytes = Uint8Array.from(atob(file), (char) => char.charCodeAt(0));
          const image = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
          const context = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
          context.drawImage(image, 0, 0);
          const { data } = context.getImageData(0, 0, image.width, image.height);
          return (
            data.reduce((sum, value, i) => sum + (i % 4 === 1 ? value : 0), 0) / (data.length / 4)
          );
        }),
      ),
    files.map((file) => Buffer.from(file).toString("base64")),
  );

test("keyframes change a filter over a video, and its export", async ({ page }) => {
  test.slow();
  await openApp(page, "video:akiyo.mp4");
  await playback(page).getByRole("button", { name: "Pause", exact: true }).click();
  const settings = await openStrength(page);
  const position = playback(page).getByRole("slider", { name: "Position" });
  await position.press("Home");
  await expect(position).toHaveAttribute("aria-valuenow", "0");

  await settings.getByRole("button", { name: "Strength", exact: true }).click();
  await page.getByRole("button", { name: "Animate", exact: true }).click();
  await setStrength(page, 0);
  const keys = page.getByRole("group", { name: "Invert keyframes" }).getByRole("button");
  await expect(keys).toHaveCount(1);
  const first = await canvasPixels(result(page));
  await position.press("End");
  // The bar is there at once, and the video a little later.
  await expect.poll(() => canvasPixels(result(page))).not.toBe(first);
  await setStrength(page, 100);
  await expect(keys).toHaveCount(2);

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
      .sort()
      .map((name) => files[name]),
  );
  // The scene is dark and hardly changes, so inverting it more and more makes it lighter.
  expect(levels.length).toBeGreaterThan(5);
  expect(levels).toEqual([...levels].sort((a, b) => a - b));
  expect(levels[levels.length - 1] - levels[0]).toBeGreaterThan(30);
});
