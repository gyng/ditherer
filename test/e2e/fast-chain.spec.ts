import { expect } from "@playwright/test";
import {
  PHONE,
  runCommand,
  test,
  openApp,
  pickFilter,
  stepSettings,
  step,
  expectSteps,
} from "./app";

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
  await step(page, "Atkinson").click();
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
  if (!(await stepSettings(page, "Invert").isVisible())) await step(page, "Invert").click();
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
    await step(page, "Floyd-Steinberg").click();
    await expect.poll(() => settings.evaluate((node) => node.scrollTop)).toBe(65);
    await page.reload();
    await expect.poll(() => settings.evaluate((node) => node.scrollTop)).toBe(65);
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
  await previews.click();
  const pictures = page.getByRole("list", { name: "Filters", exact: true }).locator("canvas");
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
