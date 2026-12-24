import { expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { strToU8, unzipSync, zipSync } from "fflate";
import {
  exitFullscreen,
  expectAccessible,
  expectNoSidewaysScroll,
  expectResultFullscreen,
  expectSteps,
  fileInput,
  loadLook,
  openApp,
  PHONE,
  runCommand,
  source,
  stepNames,
  test,
} from "./app";

test.setTimeout(60_000);

const AMBER = ["Ordered (Amber CRT)", "Scanline", "Bloom"];
const projects = (page: Page) => page.getByRole("dialog", { name: "Projects" });
const pictures = (page: Page) => page.getByRole("group", { name: "Pictures" }).getByRole("button");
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
  await runCommand(page, "Close project");
  await expect(page.getByRole("region", { name: "Project" })).toHaveCount(0);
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
  // It is another picture of the project.
  await expect(pictures(page)).toHaveCount(2);
  await pictures(page).first().click();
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

test("a project holds several pictures, each with its own filters and drawing", async ({
  page,
  browser,
}, info) => {
  await openApp(page);
  await loadLook(page, "Amber Terminal");
  await save(page, "Night");
  await page.keyboard.press("Escape");
  await expect(pictures(page)).toHaveCount(1);
  await expect(pictures(page).first()).toHaveAttribute("aria-pressed", "true");

  // One that is opened in any way joins, with the same filters to start from.
  await fileInput(page).setInputFiles("public/test-assets/image/lenna.png");
  await expect(source(page)).toHaveText("lenna.png");
  await expect(pictures(page)).toHaveCount(2);
  await expectSteps(page, AMBER);
  await page.getByRole("button", { name: "Remove Bloom" }).click();
  await expectSteps(page, AMBER.slice(0, 2));
  await pictures(page).filter({ hasText: "pepper.png" }).click();
  await expect(source(page)).toHaveText("pepper.png");
  await expectSteps(page, AMBER);
  await page.keyboard.press("PageDown");
  await expect(source(page)).toHaveText("lenna.png");
  await expectSteps(page, AMBER.slice(0, 2));

  // Several at once.
  await page
    .getByLabel("Pictures for the project")
    .setInputFiles([
      "public/test-assets/image/airplane.png",
      "public/test-assets/image/fruits.png",
    ]);
  await expect(pictures(page)).toHaveCount(4);
  await expect(source(page)).toHaveText("airplane.png");
  await expectAccessible(page, "the pictures of a project");
  // Under the stage, which keeps most of the window.
  const stage = (await page.getByRole("main", { name: "Image" }).boundingBox())!;
  const strip = (await page.getByRole("region", { name: "Project" }).boundingBox())!;
  expect(strip.y).toBeGreaterThanOrEqual(stage.y + stage.height - 1);
  expect(stage.width).toBeGreaterThan(600);
  // Each thumbnail is of its own picture, also right after going from one to another.
  const thumbs = () =>
    pictures(page)
      .locator("img")
      .evaluateAll((images: HTMLImageElement[]) =>
        images.map((image) => {
          const canvas = document.createElement("canvas");
          canvas.width = canvas.height = 1;
          const context = canvas.getContext("2d")!;
          context.drawImage(image, 0, 0, 1, 1);
          return context.getImageData(0, 0, 1, 1).data.join();
        }),
      );
  await expect.poll(async () => new Set(await thumbs()).size).toBe(4);

  await pictures(page).nth(3).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Move earlier" }).click();
  await expect(pictures(page).nth(2)).toHaveText("fruits.png");
  await pictures(page).nth(3).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Take out of project" }).click();
  await expect(pictures(page)).toHaveText(["pepper.png", "lenna.png", "fruits.png"]);
  await expect(source(page)).toHaveText("fruits.png");

  await page.reload();
  await expect(pictures(page)).toHaveText(["pepper.png", "lenna.png", "fruits.png"]);
  await expect(source(page)).toHaveText("fruits.png");

  const zipping = page.waitForEvent("download");
  await page.getByRole("button", { name: "Project actions" }).click();
  await page.getByRole("menuitem", { name: "Export all pictures" }).click();
  const zip = await zipping;
  expect(zip.suggestedFilename()).toBe("Night.zip");
  const files = unzipSync(new Uint8Array(await readFile(await zip.path())));
  expect(Object.keys(files).sort()).toEqual(["fruits.png", "lenna.png", "pepper.png"]);
  const sizes = Object.values(files).map(({ length }) => length);
  expect(new Set(sizes).size).toBe(3);
  await expect(source(page)).toHaveText("fruits.png");

  // All of them are in the file, and open elsewhere.
  await page.evaluate(() => Reflect.deleteProperty(window, "showSaveFilePicker"));
  const downloading = page.waitForEvent("download");
  await runCommand(page, "Save project to a file");
  const path = info.outputPath("night.ditherer");
  await (await downloading).saveAs(path);
  const context = await browser.newContext({ serviceWorkers: "block" });
  const other = await context.newPage();
  await openApp(other);
  await fileInput(other).setInputFiles(path);
  await expect(pictures(other)).toHaveText(["pepper.png", "lenna.png", "fruits.png"]);
  await expect(source(other)).toHaveText("fruits.png");
  await pictures(other).nth(1).click();
  await expectSteps(other, AMBER.slice(0, 2));
  await context.close();

  // A copy goes its own way.
  await runCommand(page, "Projects");
  await expect(
    projects(page).getByRole("button", { name: /^Open Night, 3 pictures/ }),
  ).toBeVisible();
  await projects(page).getByRole("textbox", { name: "Name of the project" }).fill("Day");
  await projects(page).getByRole("button", { name: "Save copy" }).click();
  await expect(projects(page).getByRole("status")).toHaveText("Saved “Day”.");
  await page.keyboard.press("Escape");
  await pictures(page).last().click({ button: "right" });
  await page.getByRole("menuitem", { name: "Take out of project" }).click();
  await expect(pictures(page)).toHaveCount(2);
  await runCommand(page, "Projects");
  await expect(
    projects(page).getByRole("button", { name: /^Open Night, 3 pictures/ }),
  ).toBeVisible();

  await page.keyboard.press("Escape");
  await page.setViewportSize(PHONE);
  await expect(pictures(page).first()).toBeInViewport();
  await expectNoSidewaysScroll(page, "a project on a phone");
});

test("a slideshow leaves the open project as it was kept", async ({ page }) => {
  await openApp(page);
  await loadLook(page, "Amber Terminal");
  await save(page, "Night");
  await page.keyboard.press("Escape");
  await runCommand(page, "Slideshow");
  const dialog = page.getByRole("dialog", { name: "Slideshow" });
  await dialog.getByRole("textbox", { name: "New look every" }).fill("0.25");
  await dialog.getByRole("button", { name: "Start" }).click();
  await expectResultFullscreen(page);
  await expect.poll(() => stepNames(page)).not.toEqual(AMBER);
  await exitFullscreen(page);
  await expect(pictures(page)).toHaveText(["pepper.png"]);
  await page.reload();
  await expect(source(page)).toHaveText("pepper.png");
  await expectSteps(page, AMBER);
});
