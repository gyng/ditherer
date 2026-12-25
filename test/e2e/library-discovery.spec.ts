import { expect, type Page } from "@playwright/test";
import {
  choose,
  expectDrawn,
  expectSteps,
  openApp,
  runCommand,
  stepAction,
  stepSettings,
  test,
} from "./app";

test.setTimeout(60_000);

const openLooks = async (page: Page) => {
  await runCommand(page, "Browse looks");
  const looks = page.getByRole("dialog", { name: "Looks", exact: true });
  const search = looks.getByRole("searchbox", { name: "Search looks and filters" });
  await expect(search).toBeFocused();
  return {
    looks,
    search,
    details: looks.getByRole("region", { name: "Details" }),
    show: (view: "Looks" | "Filters") =>
      looks
        .getByRole("group", { name: "Show" })
        .getByRole("button", { name: view, exact: true })
        .click(),
    category: (name: string) =>
      looks.getByRole("group", { name: "Category" }).getByRole("button", { name, exact: true }),
    item: (name: string) => looks.getByRole("option", { name, exact: true }),
  };
};

test("a look can be found by category or search, previewed and used", async ({ page }) => {
  await openApp(page);
  const { looks, search, details, category, item } = await openLooks(page);
  await category("Pixels & Dither").click();
  await expect(category("Pixels & Dither")).toHaveAttribute("aria-pressed", "true");
  await expect(item("Gameboy Screen")).toBeVisible();

  await search.fill("nothing is called this");
  await expect(looks.getByRole("status")).toContainText("No looks match");
  await search.fill("Gameboy Screen");
  await item("Gameboy Screen").click();
  await expect(details.getByRole("list", { name: "Filters" }).getByRole("listitem")).toHaveText([
    "Ordered",
    "Scanline",
    "Vignette",
  ]);
  await expectDrawn(details.getByRole("img", { name: "Preview of Gameboy Screen" }));
  await details.getByRole("button", { name: "Use look" }).click();
  await expect(looks).toHaveCount(0);
  await expectSteps(page, ["Ordered", "Scanline", "Vignette"]);
});

test("looks can be searched, moved through and used with the keyboard", async ({ page }) => {
  await openApp(page);
  const { looks, search, item } = await openLooks(page);
  await search.fill("Gameboy Screen");
  await expect(item("Amber Terminal")).toHaveCount(0);
  await search.press("ArrowDown");
  await expect(item("Gameboy Screen")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(looks).toHaveCount(0);
  await expectSteps(page, ["Ordered", "Scanline", "Vignette"]);
});

test("a filter can be tried with other settings, favorited and added", async ({ page }) => {
  await openApp(page);
  const { looks, search, details, show, category, item } = await openLooks(page);
  await show("Filters");
  await choose(looks, "Capability", "Uses past frames");
  await expect(item("Motion Analysis")).toBeVisible();
  await expect(item("Invert")).toHaveCount(0);
  await choose(looks, "Capability", "Any capability");

  await search.fill("Invert");
  await item("Invert").click();
  await expectDrawn(details.getByRole("img", { name: "Preview of Invert" }));
  await details.getByRole("switch", { name: "Invert R" }).click();
  await details.getByRole("button", { name: "Favorite", exact: true }).click();
  await expect(details.getByRole("button", { name: "Favorited" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await details.getByRole("button", { name: "Add to chain" }).click();
  await expect(looks).toHaveCount(0);
  await expectSteps(page, ["Floyd-Steinberg", "Invert"]);
  await expect(
    stepSettings(page, "Invert").getByRole("switch", { name: "Invert R" }),
  ).not.toBeChecked();

  await page.reload();
  const reopened = await openLooks(page);
  await reopened.show("Filters");
  await category("Favorites").click();
  await expect(item("Invert")).toBeVisible();
  await category("Recent").click();
  await expect(item("Invert")).toBeVisible();
});

test("a step leads to the looks that use its filter", async ({ page }) => {
  await openApp(page);
  await runCommand(page, "Scanline");
  await stepAction(page, "Scanline", "Find looks using this");
  const looks = page.getByRole("dialog", { name: "Looks", exact: true });
  await expect(looks.getByRole("searchbox")).toHaveValue("Scanline");
  await expect(looks.getByRole("option", { name: "Amber Terminal", exact: true })).toBeVisible();
  await expect(looks.getByRole("option", { name: "Median Palette", exact: true })).toHaveCount(0);
});

test("an empty chain offers favorites first, and one click uses them", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("ditherer-look-favorites", '["preset:Noir"]');
    localStorage.setItem("ditherer-filter-favorites", '["Invert"]');
  });
  await openApp(page);
  await runCommand(page, "Clear chain");
  const starters = page
    .getByRole("complementary", { name: "Filters" })
    .locator('button:has([data-loaded="true"])');
  await expect(starters).toHaveCount(12);
  await expect(starters.nth(0)).toHaveText("Noir");
  await expect(starters.nth(1)).toHaveText("Invert");
  await starters.nth(1).click();
  await expectSteps(page, ["Invert"]);
});
