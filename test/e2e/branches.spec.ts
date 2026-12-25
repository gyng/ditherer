import { expect, type Page } from "@playwright/test";
import { PHONE, addButton, openApp, pickFilter, test } from "./app";

const filters = (page: Page) => page.getByRole("list", { name: "Filters" }).getByRole("listitem");

const startBranch = async (page: Page) => {
  await openApp(page, "image:pepper.png");
  await page.getByRole("button", { name: "Clear chain" }).click();
  await addButton(page).click();
  await pickFilter(page, "Posterize");
  await page.getByRole("button", { name: "More actions for Posterize" }).click();
  await page.getByRole("menuitem", { name: "Add a branch" }).click();
  await pickFilter(page, "Invert");
};

test("a branch is added, blended, survives a reload and goes back into the chain", async ({
  page,
}) => {
  await startBranch(page);
  await expect(filters(page)).toHaveCount(2);
  await expect(page.getByRole("button", { name: /^Invert ?, on a branch/ })).toBeFocused();
  // The open line goes on.
  await page.getByRole("button", { name: "Add to branch" }).click();
  await pickFilter(page, "Sepia");
  await expect(filters(page).nth(2)).toContainText("on a branch");

  await page.getByRole("button", { name: "Join" }).click();
  await page.getByRole("combobox", { name: "Blend" }).click();
  await page.getByRole("option", { name: "Difference" }).click();
  await page.getByRole("button", { name: "Join" }).click();
  await expect(page.getByRole("button", { name: "Join" })).toContainText("Difference, 50%");

  await page.waitForFunction(() => location.hash.length > 10);
  await page.reload();
  await expect(page.getByRole("button", { name: "Join" })).toContainText("Difference, 50%");

  await page.getByRole("button", { name: /^Sepia ?, on a branch/ }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Put branch into the chain" }).click();
  await expect(page.getByRole("button", { name: "Join" })).toHaveCount(0);
  await expect(filters(page)).toHaveCount(3);
});

test("a press on the line puts a filter in between, on the line it is on", async ({ page }) => {
  await startBranch(page);
  const press = async (row: number, x: number) => {
    const box = (await filters(page).nth(row).boundingBox())!;
    await page.mouse.click(box.x + x, box.y + box.height - 12);
  };
  // Below the branch: its own line, then the main one.
  await press(1, 23);
  await pickFilter(page, "Sepia");
  await expect(filters(page).nth(2)).toContainText(/Sepia ?, on a branch/);
  await press(2, 7);
  await pickFilter(page, "Grayscale");
  await expect(filters(page).nth(3)).toContainText("Grayscale");
  await expect(filters(page).nth(3)).not.toContainText("on a branch");

  await page.getByRole("button", { name: /^Posterize/ }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Insert a filter below" }).click();
  await pickFilter(page, "Solarize");
  await expect(filters(page).nth(1)).toContainText("Solarize");
});

test.describe("on a phone", () => {
  test.use({ viewport: PHONE, hasTouch: true });
  test("a branch fits", async ({ page }) => {
    await startBranch(page);
    const width = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(width).toBeLessThanOrEqual(PHONE.width);
    await expect(page.getByRole("button", { name: "Join" })).toBeVisible();
  });
});
