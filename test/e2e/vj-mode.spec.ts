import { expect } from "@playwright/test";
import {
  expectDrawn,
  installClock,
  choose,
  exitFullscreen,
  expectCommandValue,
  expectResultFullscreen,
  expectSteps,
  openApp,
  original,
  playback,
  result,
  runCommand,
  setScale,
  settleEdit,
  sharedMedia,
  source,
  stepNames,
  test,
} from "./app";

test.setTimeout(60_000);

test("a slideshow swaps looks and videos, then restores the project's image and settings", async ({
  page,
}) => {
  await openApp(page);
  await setScale(page, "Input scale", "0.5×");
  await runCommand(page, "Scaling", "Pixelated");

  await runCommand(page, "Slideshow");
  const dialog = page.getByRole("dialog", { name: "Slideshow" });
  await dialog.getByRole("textbox", { name: "New look every" }).fill("0.25");
  await choose(dialog, "Show", "Random videos");
  await dialog.getByRole("textbox", { name: "New video every" }).fill("0.35");
  await dialog.getByRole("textbox", { name: "Video width" }).fill("160");
  await choose(dialog, "Scaling", "Auto");
  await dialog.getByRole("button", { name: "Start" }).click();

  await expect(dialog).toHaveCount(0);
  await expectResultFullscreen(page);
  await expect(result(page)).toHaveCSS("object-fit", "cover");
  await expect(result(page)).toHaveCSS("image-rendering", "auto");
  const details = page.getByRole("region", { name: "Slideshow details" });
  await expect(details).toHaveCount(0);
  const toggle = page.getByRole("button", { name: "Show details" });
  // It goes with the mouse pointer when nothing moves, and comes back with it.
  await expect(toggle.locator("..")).toHaveCSS("opacity", "0", { timeout: 15_000 });
  let x = 200;
  await expect(async () => {
    await page.mouse.move((x += 5), 200);
    await expect(toggle.locator("..")).toHaveCSS("opacity", "1", { timeout: 1000 });
  }).toPass({ timeout: 15_000 });
  // From the keyboard, which works however long ago the mouse moved.
  await toggle.press("Enter");
  await expect(details).toBeVisible();

  await expect.poll(() => stepNames(page)).not.toEqual(["Floyd-Steinberg"]);
  await expect.poll(() => sharedMedia(page), { timeout: 15_000 }).toMatch(/^video:/);
  await expect
    .poll(() => original(page).evaluate((canvas: HTMLCanvasElement) => canvas.width))
    .toBeLessThanOrEqual(160);

  await exitFullscreen(page);
  await expect(details).toHaveCount(0);
  await expect(source(page)).toHaveText("pepper.png");
  await expect.poll(() => sharedMedia(page)).toBe("image:pepper.png");
  await expectCommandValue(page, "Processing", "Input scale", "0.5×");
  await expectCommandValue(page, "Processing", "Scaling", "Pixelated");
  const names = await stepNames(page);
  await page.waitForTimeout(800);
  await expectSteps(page, names);
});

test("slideshow timing can follow the beat, and wrong values are explained", async ({ page }) => {
  await openApp(page);
  await page.getByRole("button", { name: "Slideshow", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Slideshow" });
  const field = (name: string) => dialog.getByRole("textbox", { name, exact: true });
  const start = dialog.getByRole("button", { name: "Start", exact: true });

  const expectRefused = async (name: string, value: string) => {
    const before = await field(name).inputValue();
    await field(name).fill(value);
    await expect(field(name)).toHaveAttribute("aria-invalid", "true");
    // The mistake is on the other tab, so Start has to bring it back.
    await dialog.getByRole("tab", { name: "Sound" }).click();
    await start.click();
    await expect(dialog.getByRole("alert")).toContainText(name);
    await expect(field(name)).toBeVisible();
    await field(name).fill(before);
  };
  await expect(field("New look every")).toHaveValue("2");
  await expectRefused("New look every", "-1");
  await choose(dialog, "Show", "Random videos");
  await expectRefused("New video every", "0");
  await expectRefused("Video width", "0");

  // A bad number of seconds does not matter once it counts beats.
  await field("New look every").fill("0");
  await choose(dialog, "New look every, unit", "beats");
  await expect(field("New look every")).toHaveValue("4");
  await expectRefused("New look every", "0");

  await start.click();
  await expectResultFullscreen(page);
  await exitFullscreen(page);
});

test("the slideshow window previews looks without touching the project", async ({ page }) => {
  await installClock(page);
  await openApp(page);
  const names = await stepNames(page);
  await page.getByRole("button", { name: "Slideshow", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Slideshow" });
  const preview = dialog.getByRole("img", { name: "Slideshow preview" });
  const picture = () => preview.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
  await expectDrawn(preview);

  // Looks change by themselves, and hold still while paused.
  await dialog.getByRole("textbox", { name: "New look every" }).fill("0.5");
  const first = await picture();
  await expect.poll(picture).not.toBe(first);
  await dialog.getByRole("button", { name: "Pause" }).click();
  // A frame that was already on its way may still arrive.
  let held = "";
  await expect
    .poll(async () => {
      const previous = held;
      held = await picture();
      return held === previous;
    })
    .toBe(true);
  await page.clock.fastForward(5000);
  expect(await picture()).toBe(held);
  await dialog.getByRole("button", { name: "Next look" }).click();
  await expect.poll(picture).not.toBe(held);

  await dialog.getByRole("button", { name: "Close" }).click();
  await expectSteps(page, names);
});

test("leaving a slideshow set to the beat ends its swaps and its sound", async ({ page }) => {
  await openApp(page);
  await page.getByRole("button", { name: "Slideshow", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Slideshow" });
  await dialog.getByRole("tab", { name: "Sound" }).click();
  await choose(dialog, "Source", "Steady beat");
  await dialog.getByRole("tab", { name: "Settings" }).click();
  await choose(dialog, "New look every, unit", "beats");
  await dialog.getByRole("textbox", { name: "New look every", exact: true }).fill("1");

  // The sound could restart the swaps while the slideshow closed, about half the time.
  for (let visit = 0; visit < 4; visit += 1) {
    const before = await stepNames(page);
    await dialog.getByRole("button", { name: "Start" }).click();
    await expectResultFullscreen(page);
    await expect.poll(() => stepNames(page)).not.toEqual(before);
    await exitFullscreen(page);
    const names = await stepNames(page);
    // Nothing marks a swap that must not happen, so allow two beats of real sound.
    await page.waitForTimeout(1200);
    expect(await stepNames(page)).toEqual(names);
    await page.getByRole("button", { name: "Slideshow", exact: true }).click();
    // It listens again, as it did before.
    await dialog.getByRole("tab", { name: "Sound" }).click();
    await expect(dialog.getByRole("status")).toHaveText("Listening to Steady beat");
  }
});

test("a slideshow of the current file keeps its scaling, focus and undo steps", async ({
  page,
}) => {
  await installClock(page);
  await openApp(page);
  await runCommand(page, "Invert");
  await runCommand(page, "Scaling", "Auto");
  const opener = page.getByRole("button", { name: "Slideshow", exact: true });
  await opener.click();
  const dialog = page.getByRole("dialog", { name: "Slideshow" });
  await dialog.getByRole("textbox", { name: "New look every", exact: true }).fill("60");
  await choose(dialog, "Show", "Current file");
  await dialog.getByRole("button", { name: "Start" }).click();
  await expectResultFullscreen(page);
  await expect(result(page)).toHaveCSS("image-rendering", "auto");
  await exitFullscreen(page);
  await expect(opener).toBeFocused();

  // Neither the slideshow's own mix nor the scale is an edit to undo.
  const looks = await stepNames(page);
  await setScale(page, "Input scale", "0.5×");
  await settleEdit(page);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => stepNames(page)).not.toEqual(looks);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expectSteps(page, looks);
});

test("a paused video comes back paused where it was after a slideshow", async ({ page }) => {
  await openApp(page, "video:akiyo.mp4");
  await playback(page).getByRole("button", { name: "Pause" }).click();
  const position = playback(page).getByRole("slider", { name: "Position" });
  await position.press("ArrowRight");
  const time = () => position.inputValue().catch(() => position.getAttribute("aria-valuenow"));
  await expect.poll(async () => Number(await time())).toBeGreaterThan(0);
  const before = Number(await time());

  await page.getByRole("button", { name: "Slideshow", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Slideshow" });
  await choose(dialog, "Show", "Random videos");
  await dialog.getByRole("textbox", { name: "New video every", exact: true }).fill("0.5");
  await dialog.getByRole("button", { name: "Start" }).click();
  await expectResultFullscreen(page);
  await expect.poll(() => sharedMedia(page)).not.toBe("video:akiyo.mp4");
  await exitFullscreen(page);

  await expect(source(page)).toHaveText("akiyo.mp4");
  await expect(playback(page).getByRole("button", { name: "Play" })).toBeVisible();
  await expect.poll(async () => Number(await time())).toBeCloseTo(before, 1);
});
