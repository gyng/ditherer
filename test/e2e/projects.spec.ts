import { expect, type Page } from "@playwright/test";
import { strToU8, zipSync } from "fflate";
import {
  expectAccessible,
  expectNoSidewaysScroll,
  expectSteps,
  fileInput,
  loadLook,
  openApp,
  PHONE,
  runCommand,
  source,
  test,
} from "./app";

test.setTimeout(60_000);

const AMBER = ["Ordered (Amber CRT)", "Scanline", "Bloom"];
const projects = (page: Page) => page.getByRole("dialog", { name: "Projects" });
const save = async (page: Page, name: string) => {
  await runCommand(page, "Projects");
  await projects(page).getByRole("textbox", { name: "Name of the project" }).fill(name);
  await projects(page).getByRole("button", { name: "Save", exact: true }).click();
  await expect(projects(page).getByRole("status")).toHaveText(`Saved “${name}”.`);
};

test("a project keeps its name, saves by itself, and opens again after something else", async ({
  page,
}) => {
  await openApp(page);
  await loadLook(page, "Amber Terminal");
  await save(page, "Night");
  await expectAccessible(page, "the projects");
  await page.keyboard.press("Escape");

  // Only filters, which a picture without a name would not be kept for.
  await page.getByRole("button", { name: "Remove Bloom" }).click();
  await expectSteps(page, AMBER.slice(0, 2));
  await fileInput(page).setInputFiles("public/test-assets/image/lenna.png");
  await expect(source(page)).toHaveText("lenna.png");
  await loadLook(page, "Gameboy Screen");

  await runCommand(page, "Projects");
  await projects(page)
    .getByRole("button", { name: /^Open Night/ })
    .click();
  await expect(projects(page)).toHaveCount(0);
  await expect(source(page)).toHaveText("pepper.png");
  await expectSteps(page, AMBER.slice(0, 2));

  await runCommand(page, "Projects");
  await projects(page).getByRole("button", { name: "Actions for Night" }).click();
  await page.getByRole("menuitem", { name: "Rename" }).click();
  // Escape ends only the renaming.
  await page.keyboard.press("Escape");
  await expect(projects(page).getByRole("button", { name: /^Open Night/ })).toBeFocused();
  await projects(page).getByRole("button", { name: "Actions for Night" }).click();
  await page.getByRole("menuitem", { name: "Rename" }).click();
  await projects(page).getByRole("textbox", { name: "Name", exact: true }).fill("Day");
  await page.keyboard.press("Enter");
  await expect(projects(page).getByRole("button", { name: /^Open Day/ })).toBeVisible();
  await projects(page).getByRole("button", { name: "Actions for Day" }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await projects(page).getByRole("button", { name: "Keep" }).click();
  await projects(page).getByRole("button", { name: "Actions for Day" }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await projects(page)
    .getByRole("group", { name: "Delete Day" })
    .getByRole("button", { name: "Delete" })
    .click();
  await expect(projects(page).getByRole("button", { name: /^Open .*, / })).toHaveCount(0);
});

test("a project file opens in another browser with its picture and filters", async ({
  page,
  browser,
}, info) => {
  await openApp(page, "image:airplane.png");
  // As in browsers that cannot save to a chosen file.
  await page.evaluate(() => Reflect.deleteProperty(window, "showSaveFilePicker"));
  await loadLook(page, "Amber Terminal");
  const downloading = page.waitForEvent("download");
  await runCommand(page, "Save project to a file");
  const path = info.outputPath("art.ditherer");
  await (await downloading).saveAs(path);

  const context = await browser.newContext({ serviceWorkers: "block" });
  const other = await context.newPage();
  await openApp(other);
  await fileInput(other).setInputFiles(path);
  await expect(source(other)).toHaveText("airplane.png");
  await expectSteps(other, AMBER);
  await runCommand(other, "Projects");
  await expect(projects(other).getByText("is open, and saves as you work")).toBeVisible();
  await context.close();
});

test("the camera does not take the place of the picture of a project", async ({ page }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const canvas = document.createElement("canvas");
      const context = canvas.getContext("2d")!;
      const draw = () => {
        context.fillRect(0, 0, canvas.width, canvas.height);
        requestAnimationFrame(draw);
      };
      draw();
      return canvas.captureStream(30);
    };
  });
  await openApp(page);
  await loadLook(page, "Amber Terminal");
  await save(page, "Night");
  await page.keyboard.press("Escape");
  await runCommand(page, "Use the camera");
  await expect(source(page)).toHaveText("Camera");
  await page.getByRole("button", { name: "Take photo" }).click();
  await expect(source(page)).toHaveText("Photo");
  await page.getByRole("button", { name: "Remove Bloom" }).click();
  await runCommand(page, "Projects");
  await expect(projects(page).getByText("is open, and saves as you work")).toHaveCount(0);
  await projects(page)
    .getByRole("button", { name: /^Open Night/ })
    .click();
  await expect(source(page)).toHaveText("pepper.png");
  await expectSteps(page, AMBER);
});

test("a project file with a damaged picture leaves everything as it is", async ({ page }) => {
  await openApp(page);
  await loadLook(page, "Amber Terminal");
  await save(page, "Good");
  await page.keyboard.press("Escape");
  const project = {
    ditherer: 1,
    title: "Bad",
    name: "bad.png",
    source: { type: "image/png" },
    images: {},
    project: { v: 2, chain: [{ n: "Invert", d: "Invert" }] },
  };
  await fileInput(page).setInputFiles({
    name: "bad.ditherer",
    mimeType: "",
    buffer: Buffer.from(
      zipSync({ "project.json": strToU8(JSON.stringify(project)), source: strToU8("no picture") }),
    ),
  });
  await expect(page.getByText("The picture in that project file is damaged")).toBeVisible();
  await expectSteps(page, AMBER);
  await runCommand(page, "Projects");
  await expect(projects(page).getByText("“Good” is open, and saves as you work")).toBeVisible();
  await expect(projects(page).getByRole("button", { name: /^Open .*, / })).toHaveCount(1);
});

test("history names each step and goes back to any of them", async ({ page }) => {
  await openApp(page);
  await loadLook(page, "Amber Terminal");
  await page.getByRole("button", { name: "Remove Bloom" }).click();
  await page.getByRole("button", { name: "Remove Scanline" }).click();
  await expectSteps(page, AMBER.slice(0, 1));
  await page.keyboard.press("Shift+H");
  const steps = page.getByRole("list", { name: "Steps" }).getByRole("button");
  await expect(steps.last()).toHaveText("Remove Scanline");
  await expect(steps.last()).toHaveAttribute("aria-current", "step");
  await expectAccessible(page, "the history");
  const count = await steps.count();
  await steps.nth(count - 3).click();
  await expect(steps.nth(count - 3)).toHaveAttribute("aria-current", "step");
  // What was undone stays, to go forward again.
  await expect(steps).toHaveCount(count);
  await steps.last().click();
  await page
    .getByRole("navigation", { name: "Panels" })
    .getByRole("button", { name: "Filters", exact: true })
    .click();
  await expectSteps(page, AMBER.slice(0, 1));

  await page.setViewportSize(PHONE);
  await runCommand(page, "History");
  await expect(steps.last()).toBeVisible();
  await expectNoSidewaysScroll(page, "the history on a phone");
});
