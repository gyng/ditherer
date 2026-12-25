import { expect } from "@playwright/test";
import {
  closeMenu,
  commandRow,
  expectCommandValue,
  expectSteps,
  loadLook,
  openApp,
  runCommand,
  source,
  step,
  stepOff,
  stepSettings,
  test,
} from "./app";

test.setTimeout(60_000);

const AMBER = ["Ordered (Amber CRT)", "Scanline", "Bloom"];
const GAMEBOY = ["Ordered (Gameboy)", "Scanline", "Vignette"];

test("the chain can be edited with the keyboard alone, and edits undone", async ({ page }) => {
  await openApp(page);
  await loadLook(page, "Amber Terminal");
  await expectSteps(page, AMBER);

  await step(page, "Ordered (Amber CRT)").focus();
  await page.keyboard.press("ArrowDown");
  await expect(step(page, "Scanline")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(stepSettings(page, "Scanline")).toBeVisible();

  await page.keyboard.press("Alt+ArrowDown");
  await expectSteps(page, ["Ordered (Amber CRT)", "Bloom", "Scanline"]);
  await expect(step(page, "Scanline")).toBeFocused();
  await expect(page.getByText("Scanline moved to 3 of 3.")).toBeAttached();

  await page.keyboard.press("Space");
  await expect(stepOff(page, "Scanline")).toBeFocused();
  await page.keyboard.press("Delete");
  await expectSteps(page, ["Ordered (Amber CRT)", "Bloom"]);
  await expect(step(page, "Bloom")).toBeFocused();

  await page.keyboard.press("Control+z");
  await expectSteps(page, ["Ordered (Amber CRT)", "Bloom", "Scanline"]);
  await expect(stepOff(page, "Scanline")).toBeVisible();
});

test("clearing the chain can be undone", async ({ page }) => {
  await openApp(page);
  await loadLook(page, "Amber Terminal");
  await runCommand(page, "Clear chain");
  await expect(page.getByText("No filters yet.")).toBeVisible();
  await page.keyboard.press("Control+z");
  await expectSteps(page, AMBER);
});

test("chains are saved, survive a reload, load, get replaced and can be deleted", async ({
  page,
}) => {
  test.setTimeout(120_000); // Each visit to the looks browser renders a page of previews.
  await openApp(page);
  await loadLook(page, "Amber Terminal");
  await runCommand(page, "Save as a look");
  const save = page.getByRole("dialog", { name: "Save as a look" });
  const name = save.getByRole("textbox", { name: "Name" });
  await expect(name).toHaveValue("Ordered (Amber CRT) + Scanline + more");
  await name.fill(" ");
  await expect(save.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  await name.fill("Mine");
  await save.getByRole("button", { name: "Save", exact: true }).click();
  await expect(save).toHaveCount(0);

  await loadLook(page, "Gameboy Screen");
  await expectSteps(page, GAMEBOY);
  await page.reload();
  await expect(source(page)).toHaveText("pepper.png");
  await runCommand(page, "Saved looks", "Mine");
  await expectSteps(page, AMBER);

  await loadLook(page, "Gameboy Screen");
  await runCommand(page, "Save as a look");
  await save.getByRole("textbox", { name: "Name" }).fill("Mine");
  await expect(save).toContainText("This replaces the saved look");
  await save.getByRole("button", { name: "Replace" }).click();
  await runCommand(page, "Clear chain");
  await runCommand(page, "Saved looks", "Mine");
  await expectSteps(page, GAMEBOY);

  await runCommand(page, "Browse looks");
  const looks = page.getByRole("dialog", { name: "Looks", exact: true });
  await looks.getByRole("option", { name: "Mine", exact: true }).click();
  await looks.getByRole("button", { name: "Delete", exact: true }).click();
  await looks.getByRole("button", { name: "Delete for good" }).click();
  await expect(looks.getByRole("option", { name: "Mine", exact: true })).toHaveCount(0);
  await looks.getByRole("button", { name: "Close" }).click();
  await expect(await commandRow(page, "Looks", "Saved looks")).toHaveAttribute(
    "aria-disabled",
    "true",
  );
});

test("project JSON restores the chain and settings it was exported with", async ({ page }) => {
  await openApp(page);
  await loadLook(page, "Amber Terminal");
  await runCommand(page, "Export project JSON");
  const exported = page.getByRole("dialog", { name: "Project JSON" });
  const json = await exported.getByRole("textbox", { name: "Project JSON" }).inputValue();
  expect(JSON.parse(json)).toBeTruthy();
  await exported.getByRole("button", { name: "Close" }).click();

  await runCommand(page, "Grayscale");
  await closeMenu(page);
  await runCommand(page, "Clear chain");
  await runCommand(page, "Import project JSON");
  const dialog = page.getByRole("dialog", { name: "Import project" });
  await dialog.getByRole("textbox", { name: "Project JSON" }).fill(json);
  await dialog.getByRole("button", { name: "Import", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expectSteps(page, AMBER);
  await expectCommandValue(page, "Processing", "Grayscale", "Off");
});

test("a step's palette survives undo and a reload", async ({ page }) => {
  await openApp(page);
  await runCommand(page, "Invert");
  await runCommand(page, "Posterize");
  const expectPalette = async () => {
    await expectSteps(page, ["Floyd-Steinberg", "Invert"]);
    const settings = stepSettings(page, "Floyd-Steinberg");
    if (!(await settings.isVisible())) await step(page, "Floyd-Steinberg").click();
    await expect
      .soft(settings.getByRole("combobox", { name: "Palette", exact: true }))
      .toHaveText("User/Adaptive");
    await expect.soft(settings.getByRole("button", { name: /^Color \d+,/ })).toHaveCount(16);
  };
  await page.keyboard.press("Control+z");
  await expectPalette();
  await page.reload();
  await expectPalette();
});

test("invalid project JSON is explained and leaves the project alone", async ({ page }) => {
  await openApp(page);
  await runCommand(page, "Import project JSON");
  const dialog = page.getByRole("dialog", { name: "Import project" });
  await dialog.getByRole("textbox", { name: "Project JSON" }).fill("{ definitely not json }");
  await dialog.getByRole("button", { name: "Import", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("Could not import");
  await dialog.getByRole("button", { name: "Close" }).click();
  await expectSteps(page, ["Floyd-Steinberg"]);
});

test("a copied link opens the same project", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openApp(page);
  await loadLook(page, "Amber Terminal");
  await runCommand(page, "Copy link to filters");
  await expect(page.getByRole("status").filter({ hasText: "Link copied" })).toBeVisible();
  const link = await page.evaluate(() => navigator.clipboard.readText());

  const visitor = await context.newPage();
  await visitor.goto(link);
  await expect(source(visitor)).toHaveText("pepper.png");
  await expectSteps(visitor, AMBER);
});

test("the link is shown when the browser blocks the clipboard", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: () => Promise.reject(new Error("blocked")) },
    });
  });
  await openApp(page);
  await runCommand(page, "Copy link to filters");
  const dialog = page.getByRole("dialog", { name: "Link", exact: true });
  await expect(dialog.getByRole("textbox", { name: "Link" })).toHaveValue(/^http.*testMedia=/);
  await dialog.getByRole("button", { name: "Copy", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("blocked copying");
});

test("undo steps back through every edit, and redo returns", async ({ page }) => {
  await openApp(page);
  await runCommand(page, "Invert");
  await runCommand(page, "Bloom");
  const states = [
    ["Floyd-Steinberg"],
    ["Floyd-Steinberg", "Invert"],
    ["Floyd-Steinberg", "Invert", "Bloom"],
  ];
  await expectSteps(page, states[2]);
  await page.locator("body").press("ControlOrMeta+z");
  await expectSteps(page, states[1]);
  await page.locator("body").press("ControlOrMeta+z");
  await expectSteps(page, states[0]);
  await page.locator("body").press("ControlOrMeta+Shift+z");
  await page.locator("body").press("ControlOrMeta+Shift+z");
  await expectSteps(page, states[2]);
});
