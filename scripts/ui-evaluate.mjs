// Captures the main screen, menu, looks and export dialog in each theme and
// size, for a person to look at. The browser specs check behavior, overflow and WCAG.
import { chromium } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const directory = path.resolve(process.env.UI_SCREENSHOT_DIR ?? "docs/ui/screenshots");
const prefix = process.env.UI_SCREENSHOT_PREFIX ?? "ui";
const baseUrl = process.env.UI_BASE_URL ?? "http://127.0.0.1:4173";
const themes = (
  process.env.UI_THEMES ?? "modern-light,modern-dark,default,xp,aero,aqua-blue"
).split(",");

fs.mkdirSync(directory, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
});
for (const theme of themes) {
  for (const [size, width, height] of [
    ["desktop", 1440, 1000],
    ["laptop", 1024, 768],
    ["phone", 390, 844],
  ]) {
    const page = await browser.newPage({ viewport: { width, height } });
    page.on("pageerror", (error) => {
      console.error(theme, size, error.message);
      process.exitCode = 1;
    });
    const capture = (name) =>
      page.screenshot({
        animations: "disabled",
        path: path.join(directory, `${prefix}-${theme}-${size}-${name}.png`),
      });
    await page.addInitScript((name) => localStorage.setItem("ditherer-theme", name), theme);
    await page.goto(`${baseUrl}/?testMedia=image%3Apepper.png`);
    await page.getByRole("img", { name: "Result", exact: true }).waitFor();
    await capture("main");
    await page.keyboard.press("/");
    await page.getByRole("dialog", { name: "Menu", exact: true }).waitFor();
    await capture("menu");
    await page.getByRole("option", { name: "Looks", exact: true }).click();
    await page.getByRole("option", { name: "Browse looks" }).click();
    await page.getByRole("dialog", { name: "Looks", exact: true }).waitFor();
    await capture("looks");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Export", exact: true }).click();
    await page.getByRole("dialog", { name: "Export", exact: true }).waitFor();
    await capture("export");
    await page.close();
  }
}
await browser.close();
