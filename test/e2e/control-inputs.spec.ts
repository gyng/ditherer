import { expect, type Page } from "@playwright/test";
import { decodeShareState, encodeShareState } from "../../src/utils/shareState";
import {
  canvasPixels,
  choose,
  expectSteps,
  openApp,
  openReplace,
  pickFilter,
  playback,
  settledPixels,
  result,
  setSlider,
  stepSettings,
  test,
  installClock,
} from "./app";

test.setTimeout(60_000);

/** Opens the app with one step and returns its settings. */
const openSettings = async (page: Page, name: string) => {
  await openApp(page);
  if (name !== "Floyd-Steinberg") {
    await openReplace(page, "Floyd-Steinberg");
    await pickFilter(page, name);
  }
  await expectSteps(page, [name]);
  return stepSettings(page, name);
};

test("choices reveal the settings that depend on them", async ({ page }) => {
  const settings = await openSettings(page, "Floyd-Steinberg");
  await expect(settings.getByRole("combobox", { name: "Row alternation" })).toBeVisible();
  await choose(settings, "Scan order", "Hilbert Curve");
  await expect(settings.getByRole("switch", { name: "Serpentine" })).toHaveCount(0);
  await expect(settings.getByRole("combobox", { name: "Error strategy" })).toBeVisible();
  await choose(settings, "Scan order", "Horizontal");
  await expect(settings.getByRole("switch", { name: "Serpentine" })).toBeVisible();
});

test("Glitch starts gently on video and preserves its damage after seeking and sharing", async ({
  page,
  browser,
}) => {
  await openApp(page, "video:akiyo.mp4");
  await playback(page).getByRole("button", { name: "Pause", exact: true }).click();
  await openReplace(page, "Floyd-Steinberg");
  await pickFilter(page, "Glitch");
  const settings = stepSettings(page, "Glitch");
  await expect(settings.getByRole("combobox", { name: "Format" })).toContainText("BMP");
  await expect(settings.getByRole("switch", { name: "Shift rows" })).toBeChecked();
  await expect(settings.getByRole("switch", { name: "Scramble data" })).not.toBeChecked();
  const mode = settings.getByRole("combobox", { name: "New damage" });
  const rate = settings.getByRole("slider", { name: "Rate", exact: true });
  await expect(mode).toContainText("At a set rate");
  await expect(rate).toHaveAttribute("aria-valuenow", "4");
  const patterns = settings.getByRole("slider", { name: "Patterns kept" });
  await expect(patterns).toHaveCount(0);

  const position = playback(page).getByRole("slider", { name: "Position" });
  await position.press("Home");
  await expect(position).toHaveAttribute("aria-valuenow", "0");
  const first = await settledPixels(page);
  await position.press("End");
  await expect.poll(() => canvasPixels(result(page))).not.toBe(first);
  await position.press("Home");
  await expect.poll(() => canvasPixels(result(page))).toBe(first);

  const other = await browser.newPage({ serviceWorkers: "block" });
  try {
    await other.goto(page.url());
    const shared = stepSettings(other, "Glitch");
    await expect(shared.getByRole("combobox", { name: "Format" })).toContainText("BMP");
    await expect(shared.getByRole("slider", { name: "Rate", exact: true })).toHaveAttribute(
      "aria-valuenow",
      "4",
    );
  } finally {
    await other.close();
  }

  await choose(settings, "New damage", "Cumulative");
  await expect(patterns).toHaveAttribute("aria-valuenow", "4");
  await setSlider(patterns, 6);
  await expect
    .poll(() => decodeShareState(new URL(page.url()).hash.slice(2)))
    .toContain('"patterns":6');
  const visitor = await browser.newPage({ serviceWorkers: "block" });
  try {
    await visitor.goto(page.url());
    const shared = stepSettings(visitor, "Glitch");
    await expect(shared.getByRole("combobox", { name: "New damage" })).toContainText("Cumulative");
    await expect(shared.getByRole("slider", { name: "Patterns kept" })).toHaveAttribute(
      "aria-valuenow",
      "6",
    );
    await expect(shared.getByRole("slider", { name: "Rate", exact: true })).toHaveAttribute(
      "aria-valuenow",
      "4",
    );
  } finally {
    await visitor.close();
  }

  await choose(settings, "New damage", "Every video frame");
  await expect(rate).toHaveCount(0);
  await expect(patterns).toHaveCount(0);
  await choose(settings, "New damage", "At a set rate");
  await expect(rate).toHaveAttribute("aria-valuenow", "4");
  await settings.getByRole("switch", { name: "Hold still" }).click();
  await expect(mode).toHaveCount(0);
  await expect(rate).toHaveCount(0);
});

test("an older Glitch link without options keeps JPEG even on video", async ({ page }) => {
  const hash = encodeShareState(JSON.stringify({ v: 2, chain: [{ n: "Glitch", i: "old" }] }));
  await page.goto("/?testMedia=video:akiyo.mp4#!" + hash);
  const settings = stepSettings(page, "Glitch");
  await expect(settings.getByRole("combobox", { name: "Format" })).toContainText("JPEG");
  await expect(settings.getByRole("combobox", { name: "New damage" })).toContainText(
    "Every video frame",
  );
});

test("a number can be typed, slid, limited to its range, explained and reset", async ({ page }) => {
  const settings = await openSettings(page, "Floyd-Steinberg");
  const value = settings.getByRole("spinbutton", { name: "Temporal bleed value" });
  const slider = settings.getByRole("slider", { name: "Temporal bleed" });
  await expect(value).toHaveValue("0");
  await setSlider(slider, 0.5, 0.05);
  await expect(value).toHaveValue("0.5");

  await value.fill("2");
  await value.press("Enter");
  await expect(value).toHaveValue("1");
  await expect(slider).toHaveAttribute("aria-valuenow", "1");
  await value.fill("0.3");
  await value.press("Escape");
  await expect(value).toHaveValue("1");

  await settings.getByRole("button", { name: "Temporal bleed", exact: true }).click();
  const about = page.getByRole("dialog", { name: "About Temporal bleed" });
  await expect(about).toContainText("Carry quantization error across frames");
  await about.getByRole("button", { name: "Reset Temporal bleed" }).click();
  await expect(value).toHaveValue("0");
});

test("a palette can be chosen, edited, extracted, imported, saved, exported and deleted", async ({
  page,
}) => {
  const settings = await openSettings(page, "Floyd-Steinberg");
  const colors = settings.getByRole("button", { name: /^Color \d+,/ });
  const theme = settings.getByRole("button", { name: /^Palette theme,/ });
  const action = (name: string) => settings.getByRole("button", { name, exact: true });

  await choose(settings, "Palette", "Nearest");
  await expect(colors).toHaveCount(0);
  await choose(settings, "Palette", "User/Adaptive");

  await theme.click();
  const themes = page.getByRole("dialog", { name: "Palette theme" });
  await themes.getByRole("combobox").fill("gameboy");
  await themes
    .getByRole("option", { name: /^Game Boy / })
    .first()
    .click();
  await expect(theme).toHaveText("Game Boy");
  const size = await colors.count();
  expect(size).toBeGreaterThan(1);
  const more = async (name: string) => {
    await action("Palette actions").click();
    await page.getByRole("menuitem", { name, exact: true }).click();
  };
  await more("Favorite");
  await action("Palette actions").click();
  await expect(page.getByRole("menuitem", { name: "Unfavorite" })).toBeVisible();
  await page.keyboard.press("Escape");

  await action("Add color").click();
  await page.getByRole("button", { name: "Add to palette" }).click();
  await expect(colors).toHaveCount(size + 1);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Add to palette" })).toHaveCount(0);
  await colors.last().press("Delete");
  await expect(colors).toHaveCount(size);
  await colors.first().click();
  await action("Remove").click();
  await expect(colors).toHaveCount(size - 1);

  await action("Extract").click();
  const extract = page.getByRole("dialog", { name: "Extract from image" });
  await choose(extract, "Method", "Distinct colors");
  await extract.getByRole("spinbutton", { name: "Number of colors" }).fill("3");
  await extract.getByRole("button", { name: "Extract from image" }).click();
  await expect(colors).toHaveCount(3);

  await action("Import").click();
  const importer = page.getByRole("dialog", { name: "Import palette" });
  const json = importer.getByRole("textbox", { name: "Palette JSON" });
  await json.fill("[1, 2]");
  await importer.getByRole("button", { name: "Import", exact: true }).click();
  await expect(importer.getByRole("alert")).toContainText("Not a palette");
  await json.fill("[[1,2,3,255],[250,251,252,255]]");
  await importer.getByRole("button", { name: "Import", exact: true }).click();
  await expect(importer).toHaveCount(0);
  await expect(colors).toHaveCount(2);

  const download = page.waitForEvent("download");
  await more("Export");
  expect((await download).suggestedFilename()).toBe("palette.json");

  await more("Save");
  const saver = page.getByRole("dialog", { name: "Save palette" });
  await saver.getByRole("button", { name: "Save", exact: true }).click();
  await expect(saver.getByRole("alert")).toContainText("Enter a name");
  await saver.getByRole("textbox", { name: "Palette name" }).fill("Dogfood");
  await saver.getByRole("button", { name: "Save", exact: true }).click();
  await expect(saver).toHaveCount(0);
  await expect(theme).toHaveText("Dogfood");
  await more("Delete");
  await expect(theme).toHaveText("Custom");
  await expect(colors).toHaveCount(2);
});

for (const { filter, setting, text } of [
  { filter: "ASCII", setting: "Background", text: "navy" },
  {
    filter: "Custom shader",
    setting: "Custom shader code",
    text: "vec3 shade(vec2 p) { return 1.0 - src(p); }",
  },
  { filter: "Program", setting: "Program code", text: "r = 255 - r; g = 255 - g; b = 255 - b;" },
]) {
  test(`${filter} text can be edited and reset`, async ({ page }) => {
    const settings = await openSettings(page, filter);
    const field = settings.getByRole("textbox", { name: setting, exact: true });
    const initial = await field.inputValue();
    await field.fill(text);
    await expect(field).toHaveValue(text);
    if (filter !== "ASCII")
      await expect(
        settings.getByRole("button", { name: filter === "Program" ? "Allow and run" : "Run code" }),
      ).toBeVisible();
    await settings.getByRole("button", { name: setting, exact: true }).click();
    await page.getByRole("button", { name: `Reset ${setting}` }).click();
    await expect(field).toHaveValue(initial);
    if (filter !== "ASCII") {
      await expect(settings.getByRole("button", { name: "Run code", exact: true })).toBeVisible();
      await field.fill(text);
      await expect(
        settings.getByRole("button", { name: filter === "Program" ? "Allow and run" : "Run code" }),
      ).toBeVisible();
    }
  });
}

test("a curve can be edited, inverted and reset", async ({ page }) => {
  const settings = await openSettings(page, "Curves");
  const points = settings.getByRole("textbox", { name: "Points points" });
  const initial = await points.inputValue();
  await settings.getByRole("button", { name: "Invert", exact: true }).click();
  await expect(points).not.toHaveValue(initial);
  await settings.getByRole("button", { name: "Points", exact: true }).click();
  await page.getByRole("button", { name: "Reset Points" }).click();
  await expect(points).toHaveValue(initial);
  await settings.getByRole("img", { name: /curve/ }).click({ position: { x: 60, y: 60 } });
  await expect(points).not.toHaveValue(initial);
});

test("a threshold map is shown in its dropdown, and animation can be played", async ({ page }) => {
  await installClock(page);
  const settings = await openSettings(page, "Ordered");
  const pattern = settings.getByRole("combobox", { name: "Threshold map" }).locator("canvas");
  const before = await canvasPixels(pattern);
  await choose(settings, "Threshold map", "Blue Noise 16×16");
  await expect.poll(() => canvasPixels(pattern)).not.toBe(before);

  await setSlider(settings.getByRole("slider", { name: "Temporal phases" }), 4);
  const play = settings.getByRole("switch", { name: "Animate", exact: true });
  const changes = async () => {
    const frame = await canvasPixels(result(page));
    await page.clock.runFor(500);
    return (await canvasPixels(result(page))) !== frame;
  };
  await expect.poll(changes).toBe(false);
  await play.click();
  await expect.poll(changes).toBe(true);
  await play.click();
  await expect.poll(changes).toBe(false);
});
