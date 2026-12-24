import { expect } from "@playwright/test";
import {
  addButton,
  canvasPixels,
  chain,
  choose,
  expectAccessible,
  expectDrawn,
  expectSteps,
  openApp,
  pickFilter,
  playback,
  result,
  step,
  stepOff,
  stepSettings,
  test,
} from "./app";

test("a right click on a filter offers what its gear does", async ({ page }) => {
  await openApp(page);
  await addButton(page).click();
  await pickFilter(page, "Bloom");
  await step(page, "Floyd-Steinberg").click({ button: "right" });
  const menu = page.getByRole("menu", { name: "Floyd-Steinberg actions" });
  await expect(menu.getByRole("menuitem", { name: "Move up" })).toBeDisabled();
  await menu.getByRole("menuitem", { name: "Turn off" }).click();
  await expect(stepOff(page, "Floyd-Steinberg")).toBeVisible();

  // The filter that is open stays open.
  await expect(stepSettings(page, "Bloom")).toBeVisible();
  await stepOff(page, "Floyd-Steinberg").click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Remove" }).click();
  await expectSteps(page, ["Bloom"]);
  await expect(menu).toBeHidden();
});

test("a right click on the picture copies it and compares it", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openApp(page);
  await expectDrawn(result(page));
  await result(page).click({ button: "right" });
  const menu = page.getByRole("menu", { name: "Image actions" });
  await expectAccessible(page, "image actions");
  await menu.getByRole("menuitem", { name: "Copy image" }).click();
  await expect(page.getByText("Image copied")).toBeVisible();
  const copied = await page.evaluate(async () => (await navigator.clipboard.read())[0].types);
  expect(copied).toContain("image/png");

  await result(page).click({ button: "right" });
  await menu.getByRole("menuitem", { name: /^Compare/ }).click();
  await expect(page.getByRole("slider", { name: /^Original and result split/ })).toBeVisible();
});

test("a filter can work at a lower resolution, and undo brings it back", async ({ page }) => {
  await openApp(page);
  await expectDrawn(result(page));
  const full = await canvasPixels(result(page));
  const size = () =>
    result(page).evaluate((canvas: HTMLCanvasElement) => [canvas.width, canvas.height]);
  const before = await size();

  await page.getByRole("button", { name: "More actions for Floyd-Steinberg" }).click();
  await page.getByRole("menuitem", { name: /^Resolution/ }).click();
  await page.getByRole("menuitemradio", { name: "50%" }).click();
  await expect.poll(() => canvasPixels(result(page))).not.toEqual(full);
  expect(await size()).toEqual(before);

  await page.getByRole("button", { name: "Quality" }).click();
  const quality = page.getByRole("dialog", { name: "Quality" });
  const choice = quality.getByRole("combobox", { name: "Floyd-Steinberg resolution" });
  await expect(choice).toHaveText("50%");
  await expectAccessible(page, "quality");
  await choose(quality, "Floyd-Steinberg resolution", "Auto");
  await expect.poll(() => canvasPixels(result(page))).toEqual(full);
  await page.keyboard.press("Escape");
  await expect(quality).toBeHidden();

  await expect(chain(page)).toBeVisible();
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => canvasPixels(result(page))).not.toEqual(full);
});

test("a click that closes a menu does not also pause the video", async ({ page }) => {
  await openApp(page, "video:akiyo.mp4");
  const pause = playback(page).getByRole("button", { name: "Pause", exact: true });
  await expect(pause).toBeVisible();
  await expectDrawn(result(page));
  await step(page, "Floyd-Steinberg").click({ button: "right" });
  const menu = page.getByRole("menu", { name: "Floyd-Steinberg actions" });
  await expect(menu).toBeVisible();
  await result(page).click({ position: { x: 20, y: 20 } });
  await expect(menu).toBeHidden();
  await expect(pause).toBeVisible();
  await result(page).click({ position: { x: 20, y: 20 } });
  await expect(playback(page).getByRole("button", { name: "Play", exact: true })).toBeVisible();
});

test("a menu goes with its filter, and does not come back with it", async ({ page }) => {
  await openApp(page);
  await addButton(page).click();
  await pickFilter(page, "Bloom");
  await expect(stepSettings(page, "Bloom")).toBeVisible();
  await step(page, "Floyd-Steinberg").click();
  await step(page, "Bloom").click({ button: "right" });
  const menu = page.getByRole("menu", { name: "Bloom actions" });
  await expect(menu).toBeVisible();
  await expect
    .poll(async () => {
      await page.keyboard.press("ControlOrMeta+z");
      return step(page, "Bloom").count();
    })
    .toBe(0);
  await expect(menu).toBeHidden();
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(step(page, "Bloom")).toBeVisible();
  await expect(menu).toBeHidden();
});
