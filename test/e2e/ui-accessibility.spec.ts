import { expect, type Locator } from "@playwright/test";
import {
  addButton,
  closeMenu,
  expectInViewport,
  expectSteps,
  filterList,
  filterSearch,
  menu,
  openApp,
  openMenu,
  PHONE,
  runCommand,
  step,
  stepSettings,
  test,
} from "./app";

test.setTimeout(60_000);

// The audio panel asks for the microphone; without an answer the page hangs.
test.use({
  permissions: ["microphone"],
  launchOptions: {
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
  },
});

test("dialogs keep focus inside and return it to what opened them", async ({ page }) => {
  await openApp(page);
  const dialog = page.getByRole("dialog");
  const expectTrapped = async () => {
    for (let press = 0; press < 3; press += 1) {
      await page.keyboard.press("Shift+Tab");
      expect(await dialog.evaluate((node) => node.contains(document.activeElement))).toBe(true);
    }
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  };

  const exportButton = page.getByRole("button", { name: "Export", exact: true });
  await exportButton.click();
  await expectTrapped();
  await expect(exportButton).toBeFocused();

  const more = page.getByRole("button", { name: "More actions for Floyd-Steinberg" });
  await more.click();
  await page.getByRole("menuitem", { name: "Audio mixer" }).click();
  await expectTrapped();
  await expect(more).toBeFocused();

  for (const command of ["Audio mixer", "Slideshow", "Browse looks"]) {
    await runCommand(page, command);
    await expect(menu(page)).toHaveCount(0);
    await expect(dialog).toBeVisible();
    await expectTrapped();
    await expect(page.getByRole("button", { name: "Menu", exact: true })).toBeFocused();
  }
});

test("export tabs follow the arrow keys", async ({ page }) => {
  await openApp(page);
  await page.getByRole("button", { name: "Export", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Export" });
  const image = dialog.getByRole("tab", { name: "Image" });
  const video = dialog.getByRole("tab", { name: "Video" });
  await image.focus();
  await page.keyboard.press("ArrowRight");
  await expect(video).toBeFocused();
  await expect(video).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowLeft");
  await expect(image).toBeFocused();
  await expect(image).toHaveAttribute("aria-selected", "true");
  await expect(dialog.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
});

test("Space on a step's More button opens it without turning the step off", async ({ page }) => {
  await openApp(page);
  await page.getByRole("button", { name: "More actions for Floyd-Steinberg" }).focus();
  await page.keyboard.press("Space");
  await expect(page.getByRole("menu")).toBeVisible();
  await expect(step(page, "Floyd-Steinberg")).toBeVisible();
});

test("a playing video does not announce its frame rate or position", async ({ page }) => {
  await openApp(page, "video:akiyo.mp4");
  const live = page.locator('[role="status"], [aria-live]:not([aria-live="off"])');
  const before = await live.allTextContents();
  const position = page.getByRole("slider", { name: "Position" });
  const time = await position.getAttribute("aria-valuenow");
  await expect(position).not.toHaveAttribute("aria-valuenow", time!);
  expect(await live.allTextContents()).toEqual(before);
});

test("every control has a name", async ({ page }) => {
  await openApp(page);
  const expectNamed = async (scope: Locator) => {
    const snapshot = await scope.ariaSnapshot();
    const unnamed = snapshot
      .split("\n")
      .filter((line) =>
        /^\s*- (button|combobox|slider|spinbutton|switch|textbox|searchbox)( \[[^\]]*\])*:?$/.test(
          line,
        ),
      );
    expect(unnamed).toEqual([]);
  };
  await expectNamed(page.locator("body"));
  for (const command of ["Audio mixer", "Slideshow", "Export image or video"]) {
    await runCommand(page, command);
    await expectNamed(page.getByRole("dialog"));
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
});

test("phone controls are at least 44px tall, and dialogs fit the screen", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await openApp(page);
  const expectTouchable = async (target: Locator) => {
    await target.scrollIntoViewIfNeeded();
    const { height } = (await target.boundingBox())!;
    expect.soft(height, String(target)).toBeGreaterThanOrEqual(44);
  };

  const settings = stepSettings(page, "Floyd-Steinberg");
  for (const target of [
    page.getByRole("button", { name: "Menu", exact: true }),
    page.getByRole("button", { name: "Export", exact: true }),
    step(page, "Floyd-Steinberg"),
    page.getByRole("button", { name: "More actions for Floyd-Steinberg" }),
    addButton(page),
    settings.getByRole("combobox", { name: "Scan order" }),
    settings.getByRole("spinbutton", { name: "Temporal bleed value" }),
    settings.getByRole("button", { name: "Extract", exact: true }),
    settings.getByRole("button", { name: /^Color 1,/ }),
  ]) {
    await expectTouchable(target);
  }

  await addButton(page).click();
  await filterSearch(page).fill("glitch");
  await expectInViewport(filterList(page));
  await expectTouchable(filterList(page).getByRole("option").first());
  await page.keyboard.press("Escape");
  await expect(filterList(page)).toHaveCount(0);

  await openMenu(page);
  await expectInViewport(menu(page));
  await expectTouchable(menu(page).getByRole("option").first());
  await closeMenu(page);

  const dialog = page.getByRole("dialog");
  for (const [command, primary] of [
    ["Export image or video", "Save"],
    ["Save as a look", "Save"],
    ["Cycle random chains", "Start"],
    ["Slideshow", "Start"],
    ["Audio mixer", "Clear mix"],
  ]) {
    await runCommand(page, command);
    await expect(dialog).toBeVisible();
    await expectInViewport(dialog);
    const button = dialog.getByRole("button", { name: primary, exact: true });
    await expectInViewport(button);
    await expectTouchable(button);
    await expectTouchable(dialog.getByRole("button", { name: "Close", exact: true }));
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  }
  await expectSteps(page, ["Floyd-Steinberg"]);
});

for (const [size, width, height] of [
  ["1440×900", 1440, 900],
  // 1440×1000 at 200% zoom.
  ["200% zoom", 720, 500],
] as const) {
  test(`large dialogs stay reachable at ${size}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openApp(page);
    const dialog = page.getByRole("dialog");
    for (const command of ["Browse looks", "Slideshow", "Audio mixer", "Export image or video"]) {
      await runCommand(page, command);
      await expect(dialog).toBeVisible();
      await expectInViewport(dialog);
      const close = dialog.getByRole("button", { name: "Close", exact: true });
      await expectInViewport(close);
      await close.click();
      await expect(dialog).toHaveCount(0);
    }
  });
}

test("shortcuts do nothing behind an open dialog", async ({ page }) => {
  await openApp(page);
  await runCommand(page, "Invert");
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Export" })).toBeVisible();
  await page.keyboard.press("/");
  await expect(menu(page)).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+z");
  await page.keyboard.press("Escape");
  await expectSteps(page, ["Floyd-Steinberg", "Invert"]);
});
