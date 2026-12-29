import { expect } from "@playwright/test";
import {
  addButton,
  canvasPixels,
  chain,
  choose,
  expectAccessible,
  expectDrawn,
  expectSteps,
  openApp,
  pickFilter,
  playback,
  result,
  runCommand,
  settleMotion,
  step,
  stepOff,
  stepSettings,
  test,
} from "./app";

test("a right click on a filter offers what its gear does", async ({ page }) => {
  await openApp(page);
  await addButton(page).click();
  await pickFilter(page, "Bloom");
  await step(page, "Floyd-Steinberg").click({ button: "right" });
  const menu = page.getByRole("menu", { name: "Floyd-Steinberg actions" });
  await expect(menu.getByRole("menuitem", { name: "Move up" })).toBeDisabled();
  await menu.getByRole("menuitem", { name: "Turn off" }).click();
  await expect(stepOff(page, "Floyd-Steinberg")).toBeVisible();

  // The filter that is open stays open.
  await expect(stepSettings(page, "Bloom")).toBeVisible();
  await stepOff(page, "Floyd-Steinberg").click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Remove" }).click();
  await expectSteps(page, ["Bloom"]);
  await expect(menu).toBeHidden();
});

test("a right click on the picture copies it and compares it", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openApp(page);
  await expectDrawn(result(page));
  await result(page).click({ button: "right" });
  const menu = page.getByRole("menu", { name: "Image actions" });
  await expectAccessible(page, "image actions");
  await menu.getByRole("menuitem", { name: "Copy image" }).click();
  await expect(page.getByText("Image copied")).toBeVisible();
  const copied = await page.evaluate(async () => (await navigator.clipboard.read())[0].types);
  expect(copied).toContain("image/png");

  await result(page).click({ button: "right" });
  await menu.getByRole("menuitem", { name: /^Compare/ }).click();
  await expect(page.getByRole("slider", { name: /^Original and result split/ })).toBeVisible();
});

test("a filter can work at a lower resolution, and undo brings it back", async ({ page }) => {
  await openApp(page);
  await expectDrawn(result(page));
  const full = await canvasPixels(result(page));
  const size = () =>
    result(page).evaluate((canvas: HTMLCanvasElement) => [canvas.width, canvas.height]);
  const before = await size();

  await page.getByRole("button", { name: "More actions for Floyd-Steinberg" }).click();
  await page.getByRole("menuitem", { name: /^Resolution/ }).click();
  await page.getByRole("menuitemradio", { name: "50%" }).click();
  await expect.poll(() => canvasPixels(result(page))).not.toEqual(full);
  expect(await size()).toEqual(before);

  await page.getByRole("button", { name: "Quality" }).click();
  const quality = page.getByRole("dialog", { name: "Quality" });
  const choice = quality.getByRole("combobox", { name: "Floyd-Steinberg resolution" });
  await expect(choice).toHaveText("50%");
  await expectAccessible(page, "quality");
  await choose(quality, "Floyd-Steinberg resolution", "Auto");
  await expect.poll(() => canvasPixels(result(page))).toEqual(full);
  await page.keyboard.press("Escape");
  await expect(quality).toBeHidden();

  await expect(chain(page)).toBeVisible();
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => canvasPixels(result(page))).not.toEqual(full);
});

test("a click that closes a menu does not also pause the video", async ({ page }) => {
  await openApp(page, "video:akiyo.mp4");
  const pause = playback(page).getByRole("button", { name: "Pause", exact: true });
  await expect(pause).toBeVisible();
  await expectDrawn(result(page));
  await step(page, "Floyd-Steinberg").click({ button: "right" });
  const menu = page.getByRole("menu", { name: "Floyd-Steinberg actions" });
  await expect(menu).toBeVisible();
  await result(page).click({ position: { x: 20, y: 20 } });
  await expect(menu).toBeHidden();
  await expect(pause).toBeVisible();
  await result(page).click({ position: { x: 20, y: 20 } });
  await expect(playback(page).getByRole("button", { name: "Play", exact: true })).toBeVisible();
});

test("a menu goes with its filter, and does not come back with it", async ({ page }) => {
  await openApp(page);
  await addButton(page).click();
  await pickFilter(page, "Bloom");
  await expect(stepSettings(page, "Bloom")).toBeVisible();
  await step(page, "Floyd-Steinberg").press("Enter");
  await step(page, "Bloom").click({ button: "right" });
  const menu = page.getByRole("menu", { name: "Bloom actions" });
  await expect(menu).toBeVisible();
  await expect
    .poll(async () => {
      await page.keyboard.press("ControlOrMeta+z");
      return step(page, "Bloom").count();
    })
    .toBe(0);
  await expect(menu).toBeHidden();
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(step(page, "Bloom")).toBeVisible();
  await expect(menu).toBeHidden();
});

test("a filter is copied to another picture, and its settings to one of its kind", async ({
  page,
}) => {
  await openApp(page);
  const strength = (name: string) => stepSettings(page, name).getByRole("spinbutton").first();
  await addButton(page).click();
  await pickFilter(page, "Bloom");
  await strength("Bloom").fill("90");
  await strength("Bloom").press("Enter");
  await step(page, "Bloom").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Copy", exact: true }).click();

  await page.getByRole("button", { name: "Clear chain" }).click();
  await runCommand(page, "Paste Bloom");
  await expectSteps(page, ["Bloom"]);
  await expect(strength("Bloom")).toHaveValue("90");

  await strength("Bloom").fill("20");
  await strength("Bloom").press("Enter");
  await step(page, "Bloom").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Paste settings" }).click();
  await expect(strength("Bloom")).toHaveValue("90");
});

test("a right click on the line and below the filters", async ({ page }) => {
  await openApp(page);
  await addButton(page).click();
  await pickFilter(page, "Invert");
  await step(page, "Floyd-Steinberg").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Copy", exact: true }).click();
  await settleMotion(page);
  const row = (await chain(page).getByRole("listitem").first().boundingBox())!;
  await page.mouse.click(row.x + 7, row.y + row.height, { button: "right" });
  const line = page.getByRole("menu", { name: "Line actions" });
  await expectAccessible(page, "line actions");
  await line.getByRole("menuitem", { name: "Paste Floyd-Steinberg" }).click();
  await expectSteps(page, ["Floyd-Steinberg", "Floyd-Steinberg", "Invert"]);

  await settleMotion(page);
  const add = (await addButton(page).boundingBox())!;
  await page.mouse.click(add.x + 40, add.y + add.height + 6, { button: "right" });
  const menu = page.getByRole("menu", { name: "Chain actions" });
  await menu.getByRole("menuitem", { name: "Add a filter" }).click();
  await pickFilter(page, "Sepia");
  await expectSteps(page, ["Floyd-Steinberg", "Floyd-Steinberg", "Invert", "Sepia"]);
});

test("a right click on a look offers it where the pointer is", async ({ page }) => {
  await openApp(page);
  await page.getByRole("button", { name: "Looks", exact: true }).click();
  const look = page.getByRole("option").nth(3);
  await settleMotion(page);
  const box = (await look.boundingBox())!;
  await page.mouse.click(box.x + 20, box.y + 20, { button: "right" });
  const menu = page.getByRole("menu", { name: / actions$/ });
  await expect(look).toHaveAttribute("aria-selected", "true");
  await settleMotion(page);
  const at = (await menu.boundingBox())!;
  expect(Math.abs(at.x - box.x - 20)).toBeLessThan(8);
  expect(Math.abs(at.y - box.y - 20)).toBeLessThan(8);
  await menu.getByRole("menuitem", { name: "Add to favorites" }).click();
  await expect(page.getByRole("button", { name: "Favorited" })).toBeVisible();
  await look.click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Use look" }).click();
  await expect(page.getByRole("dialog", { name: "Looks" })).toBeHidden();
});

test("a layer is copied, named and removed by its menu", async ({ page }) => {
  await openApp(page);
  await page.getByRole("button", { name: "Layers", exact: true }).click();
  await page.getByRole("button", { name: "Add paint" }).click();
  const layers = page.getByRole("list", { name: "Layers, from the top" });
  const names = () => layers.locator("[data-layer]").allTextContents();
  const layer = (name: string) => layers.getByRole("button", { name, exact: true });
  const pick = async (from: string, item: string) => {
    await layer(from).click({ button: "right" });
    await page.getByRole("menuitem", { name: item, exact: true }).click();
  };
  await pick("Paint 1", "Duplicate");
  await expect.poll(names).toEqual(["Paint 2", "Paint 1"]);

  await pick("Paint 2", "Rename");
  const field = layers.getByRole("textbox", { name: "Name of Paint 2" });
  await expect(field).toBeFocused();
  await field.fill("Sky");
  await field.press("Enter");
  await expect(layer("Sky")).toBeFocused();
  // Escape leaves it as it was.
  await layer("Sky").press("F2");
  await page.keyboard.type("Sea");
  await page.keyboard.press("Escape");
  await expect.poll(names).toEqual(["Sky", "Paint 1"]);

  // A stroke right after typing a name is kept, and so is the name.
  await page.keyboard.press("b");
  await expect(page.locator("[data-draws]")).toBeVisible();
  await pick("Paint 1", "Rename");
  await layers.getByRole("textbox").fill("Ground");
  const before = await canvasPixels(result(page));
  const picture = (await page.locator("[data-draws]").boundingBox())!;
  await page.mouse.move(picture.x + picture.width / 3, picture.y + picture.height / 2);
  await page.mouse.down();
  await page.mouse.move(picture.x + picture.width / 2, picture.y + picture.height / 2, {
    steps: 5,
  });
  await page.mouse.up();
  await expect.poll(names).toEqual(["Sky", "Ground"]);
  await expect(layer("Ground")).not.toBeFocused();
  await expect(layers.getByRole("textbox")).toHaveCount(0);
  await expect.poll(() => canvasPixels(result(page))).not.toEqual(before);
  await pick("Ground", "Rename");
  await layers.getByRole("textbox").fill("");
  await layers.getByRole("textbox").press("Enter");
  await expect.poll(names).toEqual(["Sky", "Paint 1"]);

  // The dots of the chosen one have the same.
  await layer("Sky").click();
  await page.getByRole("button", { name: "More actions for Sky" }).click();
  await page.getByRole("menuitem", { name: "Move down" }).click();
  // Those without a name are counted from below.
  await expect.poll(names).toEqual(["Paint 2", "Sky"]);
  await expectAccessible(page, "layers");
  await pick("Sky", "Remove");
  await expect.poll(names).toEqual(["Paint 1"]);
});
