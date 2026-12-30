import { expect } from "@playwright/test";
import {
  PHONE,
  chain,
  runCommand,
  test,
  openApp,
  pickFilter,
  stepSettings,
  step,
  expectSteps,
} from "./app";

test("timings give the same renderer explanation in the chain and frame profile", async ({
  page,
}) => {
  await openApp(page);
  await runCommand(page, "WebGPU acceleration");
  await page.keyboard.press("Escape");
  await runCommand(page, "Show filter timings");
  await page.keyboard.press("Escape");
  const reading = chain(page).getByText(/ms (WASM|JS)$/);
  await expect(reading).toHaveCSS("cursor", "help");
  await reading.hover();
  const tip = page.getByRole("tooltip");
  await expect(tip).toContainText(/WebGPU.*off/);
  const explanation = await tip.innerText();
  await page.getByRole("button", { name: "Quality", exact: true }).click();
  await page.getByRole("button", { name: "Frame profile" }).click();
  const timing = page.getByRole("group", { name: "Frame profile" }).getByText(/ms (WASM|JS)$/);
  await expect(timing).toHaveCSS("cursor", "help");
  await timing.hover();
  await expect(tip).toHaveText(explanation);
});

test("search, replace a closed dither with its palette and reset independently", async ({
  page,
}) => {
  await openApp(page);
  const search = page.getByRole("searchbox", { name: "Search active filter settings" });
  await search.fill("colors");
  await expect(page.getByRole("button", { name: /^Color \d+,/ })).toHaveCount(16);
  await search.fill("serpentine");
  await expect(page.getByRole("combobox", { name: "Palette", exact: true })).toHaveCount(0);
  await search.fill("zzzz");
  await expect(page.getByText("No matching settings")).toBeVisible();
  await search.fill("");
  await search.blur();
  await page.keyboard.press("Alt+a");
  await pickFilter(page, "Invert");
  await page.getByRole("button", { name: "Replace Floyd-Steinberg", exact: true }).click();
  await pickFilter(page, "Atkinson");
  await expectSteps(page, ["Atkinson", "Invert"]);
  await step(page, "Atkinson").press("Enter");
  const palette = stepSettings(page, "Atkinson").getByRole("combobox", {
    name: "Palette",
    exact: true,
  });
  await expect(palette).toHaveText("User/Adaptive");
  await page.keyboard.press("Alt+Shift+r");
  await expect(palette).not.toHaveText("User/Adaptive");
  await page.keyboard.press("Alt+Shift+d");
  await expectSteps(page, ["Atkinson", "Atkinson", "Invert"]);
  await page.keyboard.press("Alt+r");
  await pickFilter(page, "Bloom");
  await expectSteps(page, ["Atkinson", "Bloom", "Invert"]);
});

test("compact inspector keeps pins and expanded settings across selection and reload", async ({
  page,
}) => {
  await openApp(page);
  const compact = page.getByRole("button", { name: "Compact", exact: true });
  await expect(compact).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Strength and mask" }).click();
  await page.getByRole("button", { name: "Pin settings" }).click();
  await page.getByRole("switch", { name: "Pin Palette", exact: true }).click();
  await page.getByRole("switch", { name: "Pin Serpentine" }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Pin settings" })).toBeFocused();
  await page.keyboard.press("Alt+a");
  await pickFilter(page, "Invert");
  const pinned = page.getByRole("group", { name: /Pinned.*Floyd-Steinberg/ });
  await expect(pinned.getByRole("combobox", { name: "Palette", exact: true })).toBeVisible();
  await step(page, "Invert").press("Alt+ArrowUp");
  await expectSteps(page, ["Invert", "Floyd-Steinberg"]);
  const serpentine = pinned.getByRole("switch", { name: "Serpentine" });
  await serpentine.click();
  await expect(serpentine).not.toBeChecked();
  await expect(stepSettings(page, "Invert")).toBeVisible();
  await page.reload();
  await expect(compact).toHaveAttribute("aria-pressed", "true");
  if (!(await stepSettings(page, "Invert").isVisible())) await step(page, "Invert").press("Enter");
  await expect(pinned).toBeVisible();
  await pinned.getByRole("button", { name: "Edit Floyd-Steinberg" }).click();
  await expect(
    stepSettings(page, "Floyd-Steinberg").getByRole("switch", { name: "Serpentine" }),
  ).not.toBeChecked();
  await expect(page.getByRole("button", { name: "Strength and mask" })).toHaveAttribute(
    "aria-expanded",
    "true",
  );
});

test.describe("compact on a phone", () => {
  test.use({ viewport: PHONE, hasTouch: true });
  test("keeps the selected step in view as the chain grows and restores inspector scroll", async ({
    page,
  }) => {
    await openApp(page);
    const compact = page.getByRole("button", { name: "Compact", exact: true });
    await expect(compact).toHaveAttribute("aria-pressed", "false");
    await compact.click();
    const settings = stepSettings(page, "Floyd-Steinberg");
    await settings.evaluate((node) => {
      node.scrollTop = 65;
    });
    await expect.poll(() => settings.evaluate((node) => node.scrollTop)).toBe(65);
    await runCommand(page, "Invert");
    await expect(step(page, "Floyd-Steinberg")).toBeInViewport({ ratio: 0.99 });
    await expect(step(page, "Invert")).toBeInViewport({ ratio: 0.99 });
    await runCommand(page, "Bloom");
    await expect(step(page, "Bloom")).toBeInViewport({ ratio: 0.99 });
    const previews = page.getByRole("button", { name: "Filter previews", exact: true });
    await previews.click();
    await expect(step(page, "Bloom")).toBeInViewport({ ratio: 0.99 });
    await previews.click();
    await step(page, "Floyd-Steinberg")
      .locator("xpath=ancestor::li[1]")
      .locator('button[aria-hidden="true"][data-sortable]')
      .click();
    await expect.poll(() => settings.evaluate((node) => node.scrollTop)).toBe(65);
    await page.reload();
    // A reload can shift the browser's scroll anchor by one CSS pixel
    // as the font loads. CI consistently restored 64 for a saved 65.
    await expect
      .poll(() => settings.evaluate((node) => Math.abs(node.scrollTop - 65)))
      .toBeLessThanOrEqual(1);
  });
});

test("layout follows the viewport until the user chooses inline", async ({ page }) => {
  await openApp(page);
  const compact = page.getByRole("button", { name: "Compact", exact: true });
  await page.setViewportSize(PHONE);
  await expect(compact).toHaveAttribute("aria-pressed", "false");
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(compact).toHaveAttribute("aria-pressed", "true");
  await compact.click();
  await page.reload();
  await expect(compact).toHaveAttribute("aria-pressed", "false");
  await expect(
    page
      .getByRole("list", { name: "Filters", exact: true })
      .getByRole("group", { name: "Floyd-Steinberg settings" }),
  ).toBeVisible();
});

test("compact keeps search reachable and offers chain previews from the toolbar", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1120, height: 570 });
  await openApp(page);
  const settings = stepSettings(page, "Floyd-Steinberg");
  const search = settings.getByRole("searchbox");
  await settings.evaluate((node) => {
    node.scrollTop = node.scrollHeight;
  });
  await expect(search).toBeInViewport({ ratio: 0.99 });
  await search.fill("serpentine");
  await expect(settings.getByRole("switch", { name: "Serpentine" })).toBeInViewport();
  const previews = page.getByRole("button", { name: "Filter previews", exact: true });
  const pictures = page.getByRole("list", { name: "Filters", exact: true }).locator("canvas");
  await expect(previews).toHaveAttribute("aria-pressed", "false");
  await expect(pictures).toHaveCount(0);
  await previews.click();
  await expect(pictures).toHaveCount(1);
  await page.reload();
  await expect(previews).toHaveAttribute("aria-pressed", "true");
  await expect(pictures).toHaveCount(1);
  await previews.click();
  await expect(pictures).toHaveCount(0);
});

test("the last compact insert button never makes the list scroll", async ({ page }) => {
  await openApp(page);
  const list = page.locator("[data-compact] ol").first();
  const insert = list.locator('li:last-child > button[aria-hidden="true"][data-open]').first();
  await insert.hover();
  const overflow = () => list.evaluate((el) => el.scrollHeight - el.clientHeight);
  await expect(insert.locator("span")).toHaveCSS("opacity", "1");
  expect(await overflow()).toBe(0);
  await insert.click();
  await expect(insert).toHaveAttribute("data-open", "true");
  await insert.evaluate(async (el) => {
    await Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished));
  });
  expect(await overflow()).toBe(0);
});

test("compact row actions have an inset at the right edge", async ({ page }) => {
  await openApp(page);
  const remove = page
    .getByRole("list", { name: "Filters" })
    .getByRole("button", { name: /^Remove / })
    .first();
  const inset = await remove.evaluate(
    (button) =>
      button.parentElement!.getBoundingClientRect().right -
      button.querySelector("svg")!.getBoundingClientRect().right,
  );
  expect(inset).toBeGreaterThanOrEqual(8);
});

test("the compact toolbar and filter actions each fit on one line at 320px", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await openApp(page);
  await page.getByRole("button", { name: "Compact", exact: true }).click();
  const add = await page.getByRole("button", { name: "Add filter", exact: true }).boundingBox();
  const clear = await page.getByRole("button", { name: "Clear chain", exact: true }).boundingBox();
  expect(clear!.y).toBeCloseTo(add!.y, 0);
  expect(clear!.width).toBeGreaterThanOrEqual(44);

  // The timing can go below the name. The actions stay beside it.
  await runCommand(page, "Show filter timings");
  await page.keyboard.press("Escape");
  await expect(chain(page)).toContainText(/\d+ ms/);
  const selector = (await step(page, "Floyd-Steinberg").boundingBox())!;
  const remove = (await chain(page)
    .getByRole("button", { name: "Remove Floyd-Steinberg" })
    .boundingBox())!;
  expect(Math.abs(remove.y - selector.y)).toBeLessThan(selector.height / 2);
});

test("a Compact row selects its settings and its open selector replaces the filter", async ({
  page,
}) => {
  await openApp(page);
  await runCommand(page, "Invert");
  const name = step(page, "Floyd-Steinberg");
  await name.click();
  const picker = page.getByRole("dialog", { name: /^Replace / });
  await expect(stepSettings(page, "Floyd-Steinberg")).toBeVisible();
  await expect(picker).toHaveCount(0);
  await name.click();
  await expect(picker).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(picker).toBeHidden();
  await expect(name).toBeFocused();
  await expect(stepSettings(page, "Floyd-Steinberg")).toBeVisible();
  // The space beside the name switches steps without opening the list.
  const invert = step(page, "Invert");
  const row = page
    .locator('[data-part="step"]')
    .filter({ has: page.getByRole("button", { name: "Invert", exact: true }) });
  await row.click({ position: { x: 3, y: 12 } });
  await expect(invert).toHaveAttribute("aria-current", "step");
  await expect(picker).toHaveCount(0);
  await invert.click();
  await pickFilter(page, "Bloom");
  await expectSteps(page, ["Floyd-Steinberg", "Bloom"]);
});

test("filter shortcuts reach hidden settings and keep the filter clipboard separate", async ({
  page,
}) => {
  await openApp(page);
  await page.keyboard.press("Backslash");
  await page.keyboard.press("Alt+s");
  const search = page.getByRole("searchbox", { name: "Search active filter settings" });
  await expect(search).toBeFocused();
  await search.fill("serpentine");
  await page.keyboard.press("Alt+b");
  await expect(page.getByRole("dialog", { name: /^Branch beside/ })).toHaveCount(0);
  await search.blur();
  await page.keyboard.press("Alt+p");
  await expect(page.getByRole("button", { name: "Filter previews", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.keyboard.press("Alt+c");
  await page.keyboard.press("Alt+v");
  await expectSteps(page, ["Floyd-Steinberg", "Floyd-Steinberg"]);
  await page.keyboard.press("Alt+b");
  await expect(page.getByRole("dialog", { name: "Branch beside Floyd-Steinberg" })).toBeVisible();
  await pickFilter(page, "Invert");
  await expect(page.getByRole("button", { name: /^Invert ?, on a branch/ })).toBeVisible();
});
