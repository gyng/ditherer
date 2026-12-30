import { expect } from "@playwright/test";
import {
  addButton,
  expectSteps,
  filterList,
  filterSearch,
  openApp,
  openReplace,
  PHONE,
  runCommand,
  step,
  stepAction,
  stepSettings,
  test,
} from "./app";

test("adding a filter: search ranks, bounds and explains, and remembers recents", async ({
  page,
}) => {
  await openApp(page);
  await addButton(page).click();
  const list = filterList(page);
  const options = list.getByRole("option");
  await expect(filterSearch(page)).toBeFocused();
  await expect(list.getByRole("group", { name: "Recent" })).toHaveCount(0);
  await expect(list.getByRole("group", { name: "Dithering" })).toBeAttached();

  // Words that are not in the name still find it.
  await filterSearch(page).fill("raymarching");
  await expect(options.first()).toContainText("Heightfield Raymarch");
  await expect(options.first()).toContainText("3D & Light");
  await filterSearch(page).fill("black hole");
  await expect(options.first()).toContainText("Black Hole Lens");

  await filterSearch(page).fill("no-filter-can-match-this");
  await expect(list.getByRole("status")).toContainText("No filters match");
  await expect(options).toHaveCount(0);

  await filterSearch(page).fill("posterize");
  await expect(options.first()).toContainText("Posterize");
  await filterSearch(page).press("Enter");
  await expect(list).toHaveCount(0);
  await expectSteps(page, ["Floyd-Steinberg", "Posterize"]);
  await expect(step(page, "Posterize")).toBeFocused();

  await addButton(page).click();
  await expect(
    list.getByRole("group", { name: "Recent" }).getByRole("option", { name: /^Posterize/ }),
  ).toBeVisible();
});

test("the untouched starter opens All, then an edited filter opens its category", async ({
  page,
}) => {
  await openApp(page);
  await openReplace(page, "Floyd-Steinberg");
  const list = filterList(page);
  const category = (name: string) => list.getByRole("button", { name, exact: true });
  await expect(category("All")).toHaveAttribute("aria-pressed", "true");
  await expect(filterSearch(page)).toBeFocused();
  await expect(list.getByRole("option", { name: "Random filter" })).toBeInViewport();
  await expect(list.getByRole("group", { name: "Color", exact: true })).toBeAttached();
  await expect(list.getByRole("option", { name: /^Floyd-Steinberg/ })).toContainText("Current");
  await page.keyboard.press("Escape");
  await expect(step(page, "Floyd-Steinberg")).toBeFocused();

  await stepSettings(page, "Floyd-Steinberg").getByRole("switch", { name: "Serpentine" }).click();
  await openReplace(page, "Floyd-Steinberg");
  await expect(category("Dithering")).toHaveAttribute("aria-pressed", "true");
  await expect(filterList(page).getByRole("option", { selected: true })).toContainText(
    "Floyd-Steinberg",
  );
  await expect(filterList(page).getByRole("option", { selected: true })).toBeInViewport();
  await filterSearch(page).fill("invert");
  await page.keyboard.press("Escape");
  await expect(filterList(page)).toHaveCount(0);
  await expect(step(page, "Floyd-Steinberg")).toBeFocused();
  await expectSteps(page, ["Floyd-Steinberg"]);

  // The keyboard opens the list too, and picks from it.
  await page.keyboard.press("Enter");
  await filterSearch(page).fill("invert");
  await page.keyboard.press("Enter");
  await expectSteps(page, ["Invert"]);
  await expect(step(page, "Invert")).toBeFocused();
});

test("in the inline layout a step opens settings before the filter list, and More hides them", async ({
  page,
}) => {
  await openApp(page);
  await page.getByRole("button", { name: "Compact", exact: true }).click();
  await runCommand(page, "Invert");
  const settings = stepSettings(page, "Floyd-Steinberg");
  const name = step(page, "Floyd-Steinberg");
  await expect(settings).toHaveCount(0);
  await expect(name).toHaveAttribute("aria-expanded", "false");
  await name.click();
  await expect(settings).toBeVisible();
  await expect(stepSettings(page, "Invert")).toHaveCount(0);
  await expect(filterList(page)).toHaveCount(0);

  await name.click();
  await expect(filterList(page)).toBeVisible();
  await expect(name).toHaveAttribute("aria-expanded", "true");
  await expect(settings).toBeVisible();
  await name.click();
  await expect(filterList(page)).toHaveCount(0);

  await stepAction(page, "Floyd-Steinberg", "Hide settings");
  await expect(settings).toHaveCount(0);
  await expect(name).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(settings).toBeVisible();
});

test("a full chain says why nothing more can be added", async ({ page }) => {
  test.setTimeout(60_000);
  await openApp(page);
  for (let count = 1; count < 16; count += 1) {
    await stepAction(page, "Floyd-Steinberg", "Duplicate");
    await expect
      .poll(() => page.getByRole("list", { name: "Filters" }).getByRole("listitem").count())
      .toBe(count + 1);
  }
  await expect(addButton(page)).toBeDisabled();
  await expect(page.getByText("16 filters is the most a chain can hold.")).toBeVisible();
});

test("on phones the chain sits under the image", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await openApp(page);
  const stage = (await page.getByRole("main").boundingBox())!;
  const column = (await page.getByRole("complementary").boundingBox())!;
  const line = (await page.getByRole("contentinfo").boundingBox())!;
  expect(stage.y + stage.height).toBeLessThanOrEqual(column.y);
  expect(column.y + column.height).toBeLessThanOrEqual(line.y);
  expect(column.width).toBe(PHONE.width);
});

test("on phones a look opens its own page, with a way back", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await openApp(page);
  await runCommand(page, "Browse looks");
  const looks = page.getByRole("dialog", { name: "Looks", exact: true });
  const first = looks.getByRole("option").first();
  await first.click();
  const back = looks.getByRole("button", { name: "Back", exact: true });
  await expect(back).toBeFocused();
  await expect(looks.getByRole("button", { name: "Use look" })).toBeInViewport({ ratio: 1 });
  await back.click();
  await expect(looks.getByRole("region", { name: "Details" })).toHaveCount(0);
  await expect(first).toBeFocused();
});
