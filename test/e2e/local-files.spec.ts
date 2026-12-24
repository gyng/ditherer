import { expect, type Page } from "@playwright/test";
import {
  expectAccessible,
  expectNoSidewaysScroll,
  expectSteps,
  fileInput,
  loadLook,
  menu,
  menuSearch,
  openApp,
  PHONE,
  runCommand,
  source,
  test,
} from "./app";

test.setTimeout(60_000);

const AMBER = ["Ordered (Amber CRT)", "Scanline", "Bloom"];

/** Answers the file windows of the system with files in the private storage of the page. */
const answerPickers = (page: Page) =>
  page.addInitScript(() => {
    const folder = () => navigator.storage.getDirectory();
    Object.assign(window, {
      showOpenFilePicker: async () => {
        const name = sessionStorage.getItem("pick") ?? "";
        if (!name) throw new DOMException("closed", "AbortError");
        return [await (await folder()).getFileHandle(name)];
      },
      showSaveFilePicker: async ({ suggestedName }: { suggestedName: string }) =>
        (await folder()).getFileHandle(suggestedName, { create: true }),
    });
  });
const putFile = (page: Page, name: string, from: string) =>
  page.evaluate(
    async ([to, url]) => {
      const folder = await navigator.storage.getDirectory();
      const stream = await (await folder.getFileHandle(to, { create: true })).createWritable();
      await stream.write(await (await fetch(url)).blob());
      await stream.close();
      sessionStorage.setItem("pick", to);
    },
    [name, from],
  );
const sizeOf = (page: Page, name: string) =>
  page.evaluate(async (one) => {
    const folder = await navigator.storage.getDirectory();
    return (await (await folder.getFileHandle(one)).getFile()).size;
  }, name);
const choose = async (page: Page, name: string) => {
  await source(page).click();
  await page.getByRole("menuitem", { name }).click();
};
const status = (page: Page, text: string | RegExp) =>
  expect(page.getByRole("status").filter({ hasText: text })).toBeVisible();

test("files of this device are listed in the source menu, and open again", async ({ page }) => {
  await answerPickers(page);
  await openApp(page);
  await putFile(page, "holiday.png", "test-assets/image/lenna.png");
  await choose(page, "Open file");
  await expect(source(page)).toHaveText("holiday.png");
  await choose(page, "Example image");
  await page.getByRole("menuitemradio", { name: "airplane.png" }).click();
  await expect(source(page)).toHaveText("airplane.png");
  await page.reload();
  await expect(source(page)).toHaveText("airplane.png");
  await choose(page, "holiday.png");
  await expect(source(page)).toHaveText("holiday.png");

  await source(page).click();
  await expectAccessible(page, "the source menu");
  await page.keyboard.press("Escape");
  // One that was deleted since leaves the list.
  await page.evaluate(async () =>
    (await navigator.storage.getDirectory()).removeEntry("holiday.png"),
  );
  await choose(page, "holiday.png");
  await status(page, "holiday.png is no longer there");
  await source(page).click();
  await expect(page.getByRole("menuitem", { name: "holiday.png" })).toHaveCount(0);
  await expect(page.getByRole("menuitem", { name: "Clear recent files" })).toHaveCount(0);
  await page.keyboard.press("Escape");

  await page.setViewportSize(PHONE);
  await source(page).click();
  await expectNoSidewaysScroll(page, "the source menu");
});

test("a project saves back to its file, but not over someone else's change", async ({ page }) => {
  await answerPickers(page);
  await openApp(page);
  await loadLook(page, "Amber Terminal");
  await runCommand(page, "Save project to a file");
  await status(page, "Saved to pepper.png.ditherer");

  // Opened from there, it knows its file, also after a reload.
  await choose(page, "Example image");
  await page.getByRole("menuitemradio", { name: "airplane.png" }).click();
  await expect(source(page)).toHaveText("airplane.png");
  await choose(page, "pepper.png.ditherer");
  await expect(source(page)).toHaveText("pepper.png");
  await expectSteps(page, AMBER);
  await page.reload();
  await expect(source(page)).toHaveText("pepper.png");
  await page.getByRole("button", { name: "Remove Bloom" }).click();
  await expectSteps(page, AMBER.slice(0, 2));
  await runCommand(page, "Save project");
  await status(page, "Saved to pepper.png.ditherer");
  const size = await sizeOf(page, "pepper.png.ditherer");

  await putFile(page, "pepper.png.ditherer", "test-assets/image/lenna.png");
  const changed = await sizeOf(page, "pepper.png.ditherer");
  expect(changed).not.toBe(size);
  await runCommand(page, "Save project");
  await status(page, /was changed elsewhere/);
  expect(await sizeOf(page, "pepper.png.ditherer")).toBe(changed);
});

/** Holds back the next question or write until it is let go. */
const holdNext = (page: Page, what: "requestPermission" | "createWritable") =>
  page.evaluate((name) => {
    const own = FileSystemFileHandle.prototype as unknown as Record<string, unknown>;
    const before = own[name] as (() => Promise<unknown>) | undefined;
    if (name === "requestPermission") own.queryPermission = async () => "prompt";
    own[name] = async function hold(this: FileSystemFileHandle) {
      Object.assign(window, { isHeld: true });
      await new Promise((resolve) => Object.assign(window, { letGo: resolve }));
      if (name === "requestPermission") return "granted";
      own[name] = before;
      return before!.call(this);
    };
  }, what);
const isHeld = (page: Page) =>
  page.waitForFunction(() => (window as unknown as { isHeld?: boolean }).isHeld);
const letGo = (page: Page) =>
  page.evaluate(() => (window as unknown as { letGo: () => void }).letGo());
const saveShortcut = (page: Page) => page.keyboard.press("ControlOrMeta+Shift+S");
const FILE = "pepper.png.ditherer";

test("what is opened while a project is saved never gets into its file", async ({ page }) => {
  await answerPickers(page);
  await openApp(page);
  await loadLook(page, "Amber Terminal");
  await saveShortcut(page);
  await status(page, `Saved to ${FILE}`);
  const size = await sizeOf(page, FILE);

  // While the browser asks for permission.
  await holdNext(page, "requestPermission");
  await saveShortcut(page);
  await isHeld(page);
  await fileInput(page).setInputFiles("public/test-assets/image/lenna.png");
  await expect(source(page)).toHaveText("lenna.png");
  await letGo(page);
  await status(page, /was not saved to its file/);
  expect(await sizeOf(page, FILE)).toBe(size);

  // While the file is written, by a picture that has only filters and so no id.
  await page.reload();
  await fileInput(page).setInputFiles("public/test-assets/image/airplane.png");
  await expect(source(page)).toHaveText("airplane.png");
  await holdNext(page, "createWritable");
  await saveShortcut(page);
  await isHeld(page);
  await fileInput(page).setInputFiles("public/test-assets/image/lenna.png");
  await expect(source(page)).toHaveText("lenna.png");
  await letGo(page);
  await status(page, "Saved to airplane.png.ditherer");
  await page.keyboard.press("ControlOrMeta+k");
  await menuSearch(page).fill("Save project");
  await expect(menu(page).getByRole("option", { name: /^Save project to a file/ })).toBeVisible();
});

test("a project keeps its file through other files, broken ones, and being opened twice", async ({
  page,
}) => {
  await answerPickers(page);
  await openApp(page);
  await loadLook(page, "Amber Terminal");
  await runCommand(page, "Projects");
  const projects = page.getByRole("dialog", { name: "Projects" });
  await projects.getByRole("textbox", { name: "Name of the project" }).fill("Night");
  await projects.getByRole("button", { name: "Save", exact: true }).click();
  await expect(projects.getByRole("status")).toHaveText("Saved “Night”.");
  await page.keyboard.press("Escape");
  await saveShortcut(page);
  await status(page, "Saved to Night.ditherer");

  await fileInput(page).setInputFiles({
    name: "broken.png",
    mimeType: "image/png",
    buffer: Buffer.from("no picture"),
  });
  await expect(page.getByText("Could not open that file")).toBeVisible();
  // Another one right after a change, which is still to be saved.
  await page.getByRole("button", { name: "Remove Bloom" }).click();
  await fileInput(page).setInputFiles("public/test-assets/image/lenna.png");
  await expect(source(page)).toHaveText("lenna.png");

  for (let round = 0; round < 2; round += 1) {
    await choose(page, "Night.ditherer");
    await status(page, "Opened with your changes");
    await expect(source(page)).toHaveText("pepper.png");
    await expectSteps(page, AMBER.slice(0, 2));
  }
  await runCommand(page, "Projects");
  await expect(projects.getByRole("button", { name: /^Open Night/ })).toHaveCount(1);
  await page.keyboard.press("Escape");
  await saveShortcut(page);
  await status(page, "Saved to Night.ditherer");
});
