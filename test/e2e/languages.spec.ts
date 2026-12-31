import { expect } from "@playwright/test";
import { test } from "./app";

const messages = (code: string) =>
  import(`../../src/i18n/locales/${code}.json`, { with: { type: "json" } }).then(
    (file) => file.default as Record<string, string>,
  );

test.use({ locale: "ja-JP" });

test("offers the language of the browser once, switches in place and remembers", async ({
  page,
}) => {
  const [ja, de] = [await messages("ja"), await messages("de")];
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  // English until it is chosen.
  await expect(page.getByRole("button", { name: "Export", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "日本語で表示しますか？" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "ja");
  await expect(page.getByRole("button", { name: ja.Export, exact: true })).toBeVisible();

  const canvas = page.locator("canvas").first();
  await canvas.evaluate((node) => node.setAttribute("data-same", ""));
  await page.getByRole("button", { name: ja.Language, exact: true }).click();
  await page.getByRole("menuitemradio", { name: "Deutsch" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "de");
  await expect(page.getByRole("button", { name: de.Export, exact: true })).toBeVisible();
  // Nothing was mounted anew.
  await expect(page.locator("canvas[data-same]")).toHaveCount(1);

  // Found by the words on the screen, and by the English ones.
  await page.getByRole("button", { name: new RegExp(`^${de.Menu}`) }).click();
  await page.keyboard.type(de["Keyboard shortcuts"]);
  await expect(page.getByRole("option").first()).toContainText(de["Keyboard shortcuts"]);

  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("lang", "de");
  expect(errors).toEqual([]);
});

test("keeps English when the offer is closed, and does not ask again", async ({ page }) => {
  await page.goto("/");
  const offer = page.getByRole("button", { name: "日本語で表示しますか？" });
  await expect(offer).toBeVisible();
  await page.getByRole("button", { name: "Dismiss" }).click();
  await expect(offer).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("button", { name: "Export", exact: true })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(offer).toHaveCount(0);
});
