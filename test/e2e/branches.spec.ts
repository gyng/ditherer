import { expect, type Page } from "@playwright/test";
import { PHONE, addButton, expectDrawn, openApp, pickFilter, settleMotion, test } from "./app";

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
    await expect(filters(page).nth(row).getByRole("group").first()).toBeVisible();
    await settleMotion(page);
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

test("all previews are pinned to the line, and stay after a reload", async ({ page }) => {
  await startBranch(page);
  const pictures = page.getByRole("list", { name: "Filters" }).locator("canvas");
  await page.getByRole("button", { name: /^Posterize/ }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Preview" }).click();
  await page.getByRole("menuitem", { name: "Pin all previews" }).click();
  await expect(pictures).toHaveCount(2);
  await expectDrawn(pictures.first());
  await page.reload();
  await expect(pictures).toHaveCount(2);
  await expectDrawn(pictures.last());
});

test("while a video plays, each pinned preview is of its own filter", async ({ page }) => {
  await openApp(page, "video:akiyo.mp4");
  await page.getByRole("button", { name: "Clear chain" }).click();
  for (const name of ["Grayscale", "Sepia"]) {
    await addButton(page).click();
    await pickFilter(page, name);
  }
  await page.getByRole("button", { name: /^Grayscale/ }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Preview" }).click();
  await page.getByRole("menuitem", { name: "Pin all previews" }).click();
  const first = page.getByRole("list", { name: "Filters" }).locator("canvas").first();
  await expectDrawn(first);
  // The most color seen in it over a second.
  const color = await first.evaluate(async (canvas: HTMLCanvasElement) => {
    let most = 0;
    for (let i = 0; i < 60; i++) {
      await new Promise(requestAnimationFrame);
      const { data } = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
      for (let at = 0; at < data.length; at += 4)
        most = Math.max(most, Math.abs(data[at]! - data[at + 2]!));
    }
    return most;
  });
  expect(color).toBeLessThan(4);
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
