import { expect } from "@playwright/test";
import {
  test,
  openApp,
  runCommand,
  closeMenu,
  addButton,
  filterList,
  filterSearch,
  pickFilter,
  expectSteps,
} from "./app";

test("archive switches persist and hiding entries keeps the chain intact", async ({
  page,
  browser,
}) => {
  await openApp(page);
  const theme = page.getByRole("button", { name: /^Palette theme,/ });
  const search = page.getByPlaceholder("Search palettes");
  const checkHidden = async () => {
    await theme.click();
    await search.fill("TIC80");
    await expect(page.getByRole("option", { name: /^TIC-80/ })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await addButton(page).click();
    await filterSearch(page).fill("Despeckle");
    await expect(filterList(page).getByRole("option", { name: /^Despeckle/ })).toHaveCount(0);
    await page.keyboard.press("Escape");
  };
  const toggle = async (label: string) => {
    await runCommand(page, "Show archived " + label);
    await closeMenu(page);
  };
  await checkHidden();
  await toggle("palettes");
  await toggle("filters");
  await page.reload();
  await theme.click();
  await search.fill("TIC80");
  await page
    .getByRole("option", { name: /^TIC-80/ })
    .first()
    .click();
  await expect(theme).toHaveText("TIC-80");
  await addButton(page).click();
  await pickFilter(page, "Despeckle");
  await expectSteps(page, ["Floyd-Steinberg", "Despeckle"]);
  await toggle("palettes");
  await toggle("filters");
  await page.reload();
  await expectSteps(page, ["Floyd-Steinberg", "Despeckle"]);
  const clean = await browser.newPage({ serviceWorkers: "block" });
  try {
    await clean.goto(page.url());
    await expectSteps(clean, ["Floyd-Steinberg", "Despeckle"]);
    await expect(clean.getByRole("button", { name: "Palette theme, TIC-80" })).toBeVisible();
  } finally {
    await clean.close();
  }
  await expect(theme).toHaveText("TIC-80");
  await checkHidden();
});
