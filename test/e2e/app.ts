import path from "node:path";
import { expect, test as base, type Locator, type Page } from "@playwright/test";
import axe from "axe-core";
import { startBrowserCoverage, writeBrowserCoverage } from "./browserCoverage";

/**
 * Collects browser coverage and fails on uncaught page errors, for every test.
 * Specs that drive the app import `test` from here.
 */
export const test = base.extend<{ watchPage: void }>({
  watchPage: [
    async ({ page }, use, testInfo) => {
      const pageErrors: string[] = [];
      page.on("pageerror", (error) => pageErrors.push(error.message));
      await startBrowserCoverage(page);
      await use();
      const spec = path.basename(testInfo.file, ".spec.ts");
      await writeBrowserCoverage(
        page,
        `${spec}-${testInfo.title}`.replace(/[^a-zA-Z0-9-]+/g, "-").slice(0, 120),
      );
      expect(pageErrors, "uncaught page errors").toEqual([]);
    },
    { auto: true },
  ],
});

export const PHONE = { width: 390, height: 844 };
export const DESKTOP = { width: 1440, height: 900 };

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Images

export const result = (page: Page) => page.getByRole("img", { name: "Result", exact: true });
/** Hidden unless the view is side by side, but always drawn. */
export const original = (page: Page) => page.locator('canvas[aria-label="Original"]');

/** The result once it no longer changes, as those of the stroke in hand still come in after it. */
export const settledPixels = async (page: Page) => {
  let last = "";
  let same = 0;
  await expect
    .poll(
      async () => {
        const now = await canvasPixels(result(page));
        same = now === last ? same + 1 : 0;
        last = now;
        return same;
      },
      { intervals: [200] },
    )
    .toBeGreaterThan(2);
  return last;
};
export const canvasPixels = (canvas: Locator) =>
  canvas.evaluate((node: HTMLCanvasElement) => (node.width ? node.toDataURL() : ""));

export const isDrawn = (canvas: Locator) =>
  canvas.evaluate((node: HTMLCanvasElement) => {
    if (!node.width || !node.height) return false;
    const pixels = node.getContext("2d")!.getImageData(0, 0, node.width, node.height).data;
    return pixels.some((value, index) => index % 4 !== 3 && value > 0);
  });

export const expectDrawn = (canvas: Locator) => expect.poll(() => isDrawn(canvas)).toBe(true);

/** The name of the open file. Not shown on phones. */
export const source = (page: Page) => page.locator("#source");
export const fileInput = (page: Page) => page.getByLabel("Image, video or project file");
export const sharedMedia = (page: Page) => new URL(page.url()).searchParams.get("testMedia");

/** Opens the app on a bundled file, as "image:name" or "video:name", and waits for its result. */
export const openApp = async (page: Page, media = "image:pepper.png") => {
  await page.goto(`/?testMedia=${encodeURIComponent(media)}`);
  await expect(page.getByRole("button", { name: "Export", exact: true })).toBeEnabled();
  await expectDrawn(result(page));
  await expect(page.locator("#boot")).toHaveCount(0);
};

/** Lets a test skip ahead instead of sleeping. Time runs as usual otherwise. Call before openApp. */
export const installClock = (page: Page) => page.clock.install();
/** Skips past the delay in which undo joins edits. */
export const settleEdit = async (page: Page) => {
  // The delay starts in an effect, which can run after the edit is on screen.
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  await page.clock.fastForward(300);
};

// Menu

export const menu = (page: Page) => page.getByRole("dialog", { name: "Menu", exact: true });
export const menuSearch = (page: Page) => menu(page).getByRole("combobox");

export const openMenu = async (page: Page) => {
  if (!(await menu(page).isVisible())) {
    await page.getByRole("button", { name: "Menu", exact: true }).click();
  }
  await expect(menuSearch(page)).toBeVisible();
};

export const closeMenu = async (page: Page) => {
  await page.keyboard.press("Escape");
  await expect(menu(page)).toHaveCount(0);
};

const menuOption = (page: Page, label: string) =>
  menu(page)
    .getByRole("option")
    .filter({ has: page.getByText(label, { exact: true }) })
    .first();

/** Finds a command by its label, runs it, and picks `choice` if it opens a list. */
export const runCommand = async (page: Page, label: string, choice?: string) => {
  await openMenu(page);
  await menuSearch(page).fill(label);
  await menuOption(page, label).click();
  if (choice !== undefined) await menuOption(page, choice).click();
};

/** Opens the menu at a group and returns one of its rows, which show the current value. */
export const commandRow = async (page: Page, group: string, label: string) => {
  if (await menu(page).isVisible()) await closeMenu(page);
  await openMenu(page);
  // Settings opens its dialog, so its commands are found by search.
  if (group === "Settings") await menuSearch(page).fill(label);
  else await menuOption(page, group).click();
  // Here a row's name also holds its hint and value.
  return menu(page).getByRole("option", { name: new RegExp(`^${escapeRegExp(label)}(\\s|$)`) });
};

export const expectCommandValue = async (
  page: Page,
  group: string,
  label: string,
  value: string | RegExp,
) => {
  await expect(await commandRow(page, group, label)).toContainText(value);
  await closeMenu(page);
};

/** Sets an input or output scale to one of the menu's presets, such as "0.5×". */
export const setScale = async (page: Page, command: string, scale: string) => {
  await runCommand(page, command);
  const preset = menu(page).getByRole("button", { name: scale, exact: true });
  await preset.click();
  await expect(preset).toHaveAttribute("aria-pressed", "true");
  await closeMenu(page);
};

export const playback = (page: Page) => page.getByRole("region", { name: "Playback" });

// Chain

export const chain = (page: Page) => page.getByRole("list", { name: "Filters", exact: true });
/** The button that opens a step. */
export const step = (page: Page, name: string) =>
  chain(page).getByRole("button", { name, exact: true });
/** The same button while the step is off, which its name says. */
export const stepOff = (page: Page, name: string) =>
  chain(page).getByRole("button", { name: new RegExp(`^${escapeRegExp(name)}\\s?, off$`) });
export const stepSettings = (page: Page, name: string) =>
  page.getByRole("group", { name: `${name} settings`, exact: true });

export const stepNames = (page: Page) =>
  chain(page)
    .getByRole("listitem")
    .evaluateAll((items) =>
      items.map((item) =>
        item.querySelector("[aria-keyshortcuts]")?.textContent?.replace(/, off$/, ""),
      ),
    );

export const expectSteps = (page: Page, names: string[]) =>
  expect.poll(() => stepNames(page)).toEqual(names);

/** Runs an item of a step's More menu. The step must be open. */
export const stepAction = async (page: Page, name: string, action: string) => {
  await page.getByRole("button", { name: `More actions for ${name}`, exact: true }).click();
  await page.getByRole("menuitem", { name: action, exact: true }).click();
};

/** Opens the list that replaces an open step's filter. */
export const openReplace = async (page: Page, name: string) => {
  // Of two steps with one name, only the open one has a list.
  await step(page, name).and(page.locator('[aria-haspopup="dialog"]')).click();
  await expect(page.getByRole("dialog", { name: `Replace ${name}`, exact: true })).toBeVisible();
};

export const addButton = (page: Page) =>
  page.getByRole("button", { name: "Add filter", exact: true });
/** The filter list, open to add a filter or replace one. */
export const filterList = (page: Page) =>
  page.getByRole("dialog", { name: /^(Add a filter|Replace |Insert behind |Branch beside )/ });
export const filterSearch = (page: Page) => filterList(page).getByRole("combobox");

/** Picks a filter in the open filter list. */
export const pickFilter = async (page: Page, name: string) => {
  await filterSearch(page).fill(name);
  await filterList(page)
    .getByRole("option", { name: new RegExp(`^${escapeRegExp(name)}`) })
    .first()
    .click();
};

export const loadLook = async (page: Page, name: string) => {
  await runCommand(page, "Browse looks");
  const looks = page.getByRole("dialog", { name: "Looks", exact: true });
  await looks.getByRole("searchbox", { name: "Search looks and filters" }).fill(name);
  await looks.getByRole("option", { name, exact: true }).click();
  await looks.getByRole("button", { name: "Use look" }).click();
  await expect(looks).toHaveCount(0);
};

// Controls

export const choose = async (scope: Page | Locator, label: string, option: string) => {
  const select = scope.getByRole("combobox", { name: label, exact: true });
  await select.click();
  const page = "page" in scope ? scope.page() : scope;
  await page.getByRole("option", { name: option, exact: true }).click();
  await expect(select).toContainText(option);
};

/** Moves a slider by keyboard. `step` is what one arrow press changes. */
export const setSlider = async (slider: Locator, value: number, step = 1) => {
  await slider.press("Home");
  const current = async () => Number(await slider.getAttribute("aria-valuenow"));
  const presses = Math.round((value - (await current())) / step);
  for (let tens = 0; tens < Math.floor(presses / 10); tens += 1) {
    await slider.press("Shift+ArrowRight");
  }
  for (let ones = 0; ones < presses % 10; ones += 1) await slider.press("ArrowRight");
  await expect.poll(current).toBeCloseTo(value, 5);
};

/** Waits for what is fading or sliding in. Text mid-fade fails on contrast, and a rising window measures low. */
export const settleMotion = (page: Page) =>
  page.evaluate(async () => {
    const entrances = document
      .getAnimations()
      .filter((animation) => animation.effect?.getComputedTiming().endTime !== Infinity);
    await Promise.allSettled(entrances.map((animation) => animation.finished));
  });

// Whole-page checks. Soft, so one run reports every screen of a theme.

/**
 * Runs axe in the page itself. Its Playwright wrapper took 10 to 50 times as
 * long as the rules, sending every passing element through a second page.
 */
export const expectAccessible = async (page: Page, screen: string) => {
  // Only the top frame is checked, so there must not be another.
  expect(page.frames()).toHaveLength(1);
  if (!(await page.evaluate(() => "axe" in window))) await page.evaluate(axe.source);
  await settleMotion(page);
  const violations = await page.evaluate(async () => {
    const results = await (window as unknown as { axe: typeof axe }).axe.run(document, {
      runOnly: ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"],
      resultTypes: ["violations"],
    });
    return results.violations;
  });
  expect
    .soft(
      violations.map(({ id, nodes }) => ({
        id,
        nodes: nodes.map(({ target, failureSummary }) => ({ target, failureSummary })),
      })),
      screen,
    )
    .toEqual([]);
};

export const expectNoSidewaysScroll = async (page: Page, screen: string) =>
  expect
    .soft(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
      `${screen} overflows`,
    )
    .toBeLessThanOrEqual(0);

export const expectInViewport = async (locator: Locator) => {
  await settleMotion(locator.page());
  const box = (await locator.boundingBox())!;
  const viewport = locator.page().viewportSize()!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
  expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
};

export const exitFullscreen = async (page: Page) => {
  // Headless Chrome does not route Escape through its fullscreen browser UI.
  await page.evaluate(() => document.exitFullscreen());
  await expect.poll(() => page.evaluate(() => document.fullscreenElement === null)).toBe(true);
};

export const expectResultFullscreen = (page: Page) =>
  expect
    .poll(() =>
      result(page).evaluate((canvas) => Boolean(document.fullscreenElement?.contains(canvas))),
    )
    .toBe(true);

/** Collects what the page logs as an error, from now on. */
export const watchErrors = (page: Page) => {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  return errors;
};

/** How light the green of each PNG is, up to 255. */
export const brightness = (page: Page, files: Uint8Array[]) =>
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
