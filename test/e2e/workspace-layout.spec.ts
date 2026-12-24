import { expect } from "@playwright/test";
import {
  addButton,
  closeMenu,
  DESKTOP,
  exitFullscreen,
  expectDrawn,
  expectResultFullscreen,
  openApp,
  original,
  PHONE,
  result,
  runCommand,
  setScale,
  source,
  test,
} from "./app";

for (const [device, viewport] of [
  ["desktop", DESKTOP],
  ["phone", PHONE],
] as const) {
  test(`side by side shows both images whole on ${device}, and is remembered`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await openApp(page);
    await expect(original(page)).toBeHidden();
    await runCommand(page, "Side by side");
    await closeMenu(page);

    const expectBoth = async () => {
      await expectDrawn(original(page));
      await expectDrawn(result(page));
      const stage = (await page.getByRole("main").boundingBox())!;
      const boxes = await Promise.all(
        [original(page), result(page)].map(async (image) => (await image.boundingBox())!),
      );
      for (const box of boxes) {
        expect(box.width).toBeGreaterThan(50);
        expect(box.x).toBeGreaterThanOrEqual(stage.x);
        expect(box.y).toBeGreaterThanOrEqual(stage.y);
        expect(box.x + box.width).toBeLessThanOrEqual(stage.x + stage.width);
        expect(box.y + box.height).toBeLessThanOrEqual(stage.y + stage.height);
      }
      const [a, b] = boxes;
      expect(a.x + a.width <= b.x || a.y + a.height <= b.y).toBe(true);
    };
    await expect(original(page)).toBeVisible();
    await expectBoth();

    await page.reload();
    await expect(original(page)).toBeVisible();
    await expectBoth();

    await runCommand(page, "Side by side");
    await closeMenu(page);
    await expect(original(page)).toBeHidden();
  });
}

test("the original can be shown in place of the result", async ({ page }) => {
  await openApp(page);
  const button = page.getByRole("button", { name: "Show original", exact: true });
  await button.click();
  await expect(button).toHaveAttribute("aria-pressed", "true");
  const shown = page.getByRole("img", { name: "Original", exact: true });
  await expectDrawn(shown);
  // Covered, and not read out either.
  await expect(result(page)).toHaveCount(0);
  await button.click();
  await expect(result(page)).toHaveCount(1);
  await expect(shown).toHaveCount(0);
});

test("compare splits the image, and holding Space shows the original", async ({ page }) => {
  await openApp(page);
  await runCommand(page, "Side by side");
  await runCommand(page, "Compare");
  await closeMenu(page);
  // Compare replaces side by side, since both show the original.
  await expect(original(page)).toBeHidden();
  const split = page.getByRole("slider", { name: /^Original and result split/ });
  // The cover that dissolves between looks comes before it.
  const overlay = page.locator('main canvas[aria-hidden="true"]').last();
  await expectDrawn(overlay);

  await split.fill("73");
  await expect(overlay).toHaveCSS("clip-path", "inset(0px 27% 0px 0px)");
  await split.focus();
  await page.keyboard.press("ArrowRight");
  await expect(split).toHaveValue("74");
  await page.keyboard.down("Space");
  await expect(overlay).toHaveCSS("clip-path", /^inset\(0px( 0%.*)?\)$/);
  await page.keyboard.up("Space");
  await expect(overlay).toHaveCSS("clip-path", "inset(0px 26% 0px 0px)");

  await runCommand(page, "Compare");
  await closeMenu(page);
  await expect(split).toHaveCount(0);
});

test("fullscreen fits or fills the screen, and leaves cleanly", async ({ page }) => {
  await openApp(page);
  for (const [command, fit] of [
    ["Fullscreen", "contain"],
    ["Fullscreen, fill screen", "cover"],
  ]) {
    await runCommand(page, command);
    await expectResultFullscreen(page);
    await expect(result(page)).toHaveCSS("object-fit", fit);
    await exitFullscreen(page);
    await expect(page.getByRole("contentinfo")).toBeInViewport();
    await expectDrawn(result(page));
  }
});

for (const [name, width, height] of [
  ["a small desktop", 1024, 768],
  ["a tablet", 900, 900],
  ["a phone", 390, 844],
  // 1440×1000 at 200% zoom.
  ["200% zoom", 720, 500],
] as const) {
  test(`the shell fits ${name} without scrolling the page`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openApp(page);
    const overflow = await page.evaluate(() => {
      const { scrollWidth, scrollHeight, clientWidth, clientHeight } = document.documentElement;
      return { x: scrollWidth - clientWidth, y: scrollHeight - clientHeight };
    });
    expect(overflow.x).toBeLessThanOrEqual(0);
    expect(overflow.y).toBeLessThanOrEqual(0);
    await expect(result(page)).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole("button", { name: "Menu", exact: true })).toBeInViewport({
      ratio: 1,
    });
    await expect(page.getByRole("button", { name: "Export", exact: true })).toBeInViewport({
      ratio: 1,
    });
    // The chain scrolls inside its own column.
    const add = addButton(page);
    await add.scrollIntoViewIfNeeded();
    await expect(add).toBeInViewport({ ratio: 1 });
  });
}

test("the bottom line shows the file's resolution and zoom, but not on phones", async ({
  page,
}) => {
  await page.setViewportSize(DESKTOP);
  await openApp(page);
  const line = page.getByRole("contentinfo");
  const readout = line.getByRole("button", { name: /^Zoom, / });
  const zoom = async () => Number(/(\d+)%$/.exec((await readout.textContent())!)![1]);
  const expectZoomMatchesCanvas = () =>
    expect
      .poll(
        async () =>
          (await zoom()) - Math.round(((await result(page).boundingBox())!.width / 256) * 100),
      )
      .toBe(0);

  await expect(source(page)).toHaveText("pepper.png");
  await expect(line.getByText("256 × 256", { exact: true })).toBeVisible();
  await expectZoomMatchesCanvas();
  const large = await zoom();

  await page.setViewportSize({ width: 1280, height: 420 });
  await expect.poll(zoom).toBeLessThan(large);
  await expectZoomMatchesCanvas();

  // The resolution is the file's, whatever the input is scaled to.
  await setScale(page, "Input scale", "0.5×");
  await expect(line.locator('[data-tip*="Result: 128 × 128 pixels"]')).toBeVisible();
  await expect(line.getByText("256 × 256", { exact: true })).toBeVisible();
  await expectZoomMatchesCanvas();

  // The same scale, straight from the line.
  await line.getByRole("button", { name: "Quality" }).click();
  await page
    .getByRole("dialog", { name: "Quality" })
    .getByRole("button", { name: "2×" })
    .first()
    .click();
  await expect(line.locator('[data-tip*="Result: 512 × 512 pixels"]')).toBeVisible();
  await page.keyboard.press("Escape");

  // A phone keeps the icon.
  await page.setViewportSize(PHONE);
  await expect(source(page)).toBeVisible();
  await expect(source(page).getByText("pepper.png")).toBeHidden();
  await expect(readout).toBeHidden();
  await expect(line.getByText("256 × 256", { exact: true })).toBeHidden();
});

test("a picture that is flicked rolls on, and swings back from its limits", async ({ page }) => {
  await openApp(page);
  const picture = result(page);
  const x = async () => (await picture.boundingBox())!.x;
  const start = (await picture.boundingBox())!;
  const middle = { x: start.x + start.width / 2, y: start.y + start.height / 2 };
  await page.mouse.move(middle.x, middle.y);
  await page.mouse.down();
  await page.mouse.move(middle.x - 60, middle.y, { steps: 6 });
  await page.mouse.up();
  await expect.poll(x).toBeLessThan(start.x - 75);

  // Pulled far out, a part of it stays in view.
  await page.getByRole("button", { name: "Fit", exact: true }).click();
  await expect.poll(x).toBeCloseTo(start.x, 0);
  await page.mouse.move(middle.x, middle.y);
  await page.mouse.down();
  await page.mouse.move(2, middle.y, { steps: 6 });
  await page.mouse.move(middle.x, middle.y, { steps: 6 });
  await page.mouse.move(2, middle.y, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await x()) + start.width).toBeGreaterThan(90);
});

test("a picture that fits can be dragged too, and Fit puts it back", async ({ page }) => {
  // Without motion it stops where it is let go of.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openApp(page);
  const picture = result(page);
  const place = async () => {
    const { x, y } = (await picture.boundingBox())!;
    return { x: Math.round(x), y: Math.round(y) };
  };
  const fitted = await place();
  await picture.hover();
  await page.mouse.wheel(0, 120);
  await expect.poll(async () => (await place()).x).toBeGreaterThan(fitted.x);
  await page.getByRole("button", { name: "Fit", exact: true }).click();
  await expect.poll(place).toEqual(fitted);

  await picture.hover();
  await page.mouse.down();
  await page.mouse.move(fitted.x + 60, fitted.y + 60);
  const from = await place();
  await page.mouse.move(fitted.x + 130, fitted.y + 100, { steps: 5 });
  await page.mouse.up();
  await expect.poll(place).toEqual({ x: from.x + 70, y: from.y + 40 });

  await page.getByRole("button", { name: "Fit", exact: true }).click();
  await expect.poll(place).toEqual(fitted);
});

test("the wheel zooms at the pointer, and a drag pans without pausing", async ({ page }) => {
  await openApp(page);
  const picture = result(page);
  const readout = page.getByRole("button", { name: /^Zoom, / });
  const fitted = await picture.boundingBox();
  const label = await readout.textContent();
  await picture.hover();
  for (let i = 0; i < 6; i += 1) await page.mouse.wheel(0, -120);
  await expect
    .poll(async () => (await picture.boundingBox())!.width)
    .toBeGreaterThan(fitted!.width * 2);
  await expect(readout).not.toHaveText(label!);
  // It glides to its size, so wait until it stays there.
  let last = 0;
  await expect
    .poll(async () => {
      const { width } = (await picture.boundingBox())!;
      const still = width === last;
      last = width;
      return still;
    })
    .toBe(true);

  // Without motion it stops where it is let go of.
  await page.emulateMedia({ reducedMotion: "reduce" });
  const before = (await picture.boundingBox())!;
  const middle = { x: fitted!.x + fitted!.width / 2, y: fitted!.y + fitted!.height / 2 };
  await page.mouse.move(middle.x, middle.y);
  await page.mouse.down();
  await page.mouse.move(middle.x - 60, middle.y - 40, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await picture.boundingBox())!.x).toBeCloseTo(before.x - 60, 0);

  await readout.click();
  await page.getByRole("menuitem", { name: "Fit" }).click();
  await expect(readout).toHaveText(label!);
});
