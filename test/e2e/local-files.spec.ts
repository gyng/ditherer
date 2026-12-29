import { expect, type Page } from "@playwright/test";
import {
  choose as chooseOption,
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

const AMBER = ["Ordered", "Scanline", "Bloom"];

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
  const bar = page.getByRole("dialog", { name: "Command bar" });
  await bar.getByRole("combobox").fill("Save project");
  await expect(bar.getByRole("option", { name: /^Save project to a file/ })).toBeVisible();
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
  await runCommand(page, "Close project");
  await fileInput(page).setInputFiles("public/test-assets/image/lenna.png");
  await expect(source(page)).toHaveText("lenna.png");

  for (let round = 0; round < 2; round += 1) {
    await choose(page, "Night.ditherer");
    await expect(page.getByText("Opened with your later changes")).toBeVisible();
    await expect(source(page)).toHaveText("pepper.png");
    await expectSteps(page, AMBER.slice(0, 2));
  }
  await runCommand(page, "Projects");
  await expect(projects.getByRole("button", { name: /^Open Night/ })).toHaveCount(1);
  await page.keyboard.press("Escape");
  await saveShortcut(page);
  await status(page, "Saved to Night.ditherer");
});

/** Holds back the decoding of every picture until it is let go. */
const holdPictures = (page: Page) =>
  page.evaluate(() => {
    const own = HTMLImageElement.prototype;
    const src = Object.getOwnPropertyDescriptor(own, "src")!;
    const { decode } = own;
    const held: (() => void)[] = [];
    let go = () => {};
    const isLetGo = new Promise<void>((resolve) => (go = resolve));
    Object.defineProperty(own, "src", {
      ...src,
      set(this: HTMLImageElement, url: string) {
        if (url.startsWith("blob:")) held.push(() => src.set!.call(this, url));
        else src.set!.call(this, url);
      },
    });
    own.decode = async function wait(this: HTMLImageElement) {
      await isLetGo;
      return decode.call(this);
    };
    Object.assign(window, {
      heldPictures: held,
      letPicturesGo: () => {
        Object.defineProperty(own, "src", src);
        own.decode = decode;
        for (const load of held.splice(0)) load();
        go();
      },
    });
  });
const heldPictures = (page: Page) =>
  page.evaluate(() => (window as unknown as { heldPictures: unknown[] }).heldPictures.length);
const letPicturesGo = (page: Page) =>
  page.evaluate(() => (window as unknown as { letPicturesGo: () => void }).letPicturesGo());

test("the file chosen last is the one that stays open", async ({ page }) => {
  await openApp(page);
  await holdPictures(page);
  await fileInput(page).setInputFiles("public/test-assets/image/lenna.png");
  await expect.poll(() => heldPictures(page)).toBeGreaterThan(0);
  const slow = await heldPictures(page);
  await fileInput(page).setInputFiles("public/test-assets/image/airplane.png");
  await expect.poll(() => heldPictures(page)).toBeGreaterThan(slow);
  // The later one is decoded first.
  await page.evaluate(() => {
    const { heldPictures: held } = window as unknown as { heldPictures: (() => void)[] };
    held.reverse();
  });
  await letPicturesGo(page);
  await expect(source(page)).toHaveText("airplane.png");
  await expect(page.getByText("LOADING", { exact: false })).toHaveCount(0);
  await expect(source(page)).toHaveText("airplane.png");
});

test("nothing is saved while another project opens, and the file can be opened as it was saved", async ({
  page,
}) => {
  await answerPickers(page);
  await openApp(page);
  await loadLook(page, "Amber Terminal");
  await saveShortcut(page);
  await status(page, `Saved to ${FILE}`);
  const size = await sizeOf(page, FILE);
  await runCommand(page, "Projects");
  const projects = page.getByRole("dialog", { name: "Projects" });
  await projects.getByRole("textbox", { name: "Name of the project" }).fill("Night");
  await projects.getByRole("button", { name: "Save", exact: true }).click();
  await expect(projects.getByRole("status")).toHaveText("Saved “Night”.");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Remove Bloom" }).click();
  await expectSteps(page, AMBER.slice(0, 2));

  await holdPictures(page);
  await choose(page, FILE);
  await expect.poll(() => heldPictures(page)).toBeGreaterThan(0);
  await letPicturesGo(page);
  await expect(page.getByText("Opened with your later changes")).toBeVisible();
  await expectSteps(page, AMBER.slice(0, 2));

  await holdPictures(page);
  await page.getByRole("button", { name: "Open as saved" }).click();
  await expect.poll(() => heldPictures(page)).toBeGreaterThan(0);
  await letPicturesGo(page);
  await expectSteps(page, AMBER);
  expect(await sizeOf(page, FILE)).toBe(size);

  // While a picture opens.
  await holdPictures(page);
  await fileInput(page).setInputFiles("public/test-assets/image/lenna.png");
  await expect.poll(() => heldPictures(page)).toBeGreaterThan(0);
  await saveShortcut(page);
  await status(page, "Something is still opening. Save again in a moment");
  await letPicturesGo(page);
  await expect(source(page)).toHaveText("lenna.png");
  expect(await sizeOf(page, FILE)).toBe(size);
});

test("a save right after a slideshow does not take its video", async ({ page }) => {
  await answerPickers(page);
  await openApp(page, "video:akiyo.mp4");
  await saveShortcut(page);
  await status(page, "Saved to akiyo.mp4.ditherer");
  const size = await sizeOf(page, "akiyo.mp4.ditherer");
  await runCommand(page, "Slideshow");
  const dialog = page.getByRole("dialog", { name: "Slideshow" });
  await chooseOption(dialog, "Show", "Random videos");
  await dialog.getByRole("textbox", { name: "New video every" }).fill("0.35");
  await dialog.getByRole("button", { name: "Start" }).click();
  await expect(page).not.toHaveURL(/akiyo/);
  await saveShortcut(page);
  await status(page, "End the slideshow first to save the project");

  // Give only the restore a fresh media cache key. A warm-up during the
  // slideshow must not satisfy the wait, even if it also chose akiyo.
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(/akiyo.*restore-test/, async (route) => {
    await held;
    await route.continue();
  });
  const restoring = page.waitForRequest(/akiyo.*restore-test/);
  await page.evaluate(async () => {
    const proto = HTMLMediaElement.prototype;
    const src = Object.getOwnPropertyDescriptor(proto, "src")!;
    Object.defineProperty(proto, "src", {
      ...src,
      set(this: HTMLMediaElement, url: string) {
        if (document.fullscreenElement || !url.includes("akiyo")) {
          src.set!.call(this, url);
          return;
        }
        Object.defineProperty(proto, "src", src);
        const fresh = new URL(url, location.href);
        fresh.searchParams.set("restore-test", "1");
        src.set!.call(this, fresh.href);
      },
    });
    await document.exitFullscreen();
  });
  await restoring;
  await expect(page.getByRole("button", { name: "Menu", exact: true })).toBeVisible();
  await saveShortcut(page);
  await status(page, "Something is still opening. Save again in a moment");
  expect(await sizeOf(page, "akiyo.mp4.ditherer")).toBe(size);
  release();
  await expect(source(page)).toHaveText("akiyo.mp4");
});

test("what is still loading gives way to what is chosen after it, unless that cannot open", async ({
  page,
}) => {
  await openApp(page);
  await holdPictures(page);
  await fileInput(page).setInputFiles("public/test-assets/image/lenna.png");
  await expect.poll(() => heldPictures(page)).toBeGreaterThan(0);
  await runCommand(page, "New canvas");
  await page
    .getByRole("dialog", { name: "New canvas" })
    .getByRole("button", { name: "Create" })
    .click();
  await expect(source(page)).toHaveText("Canvas");
  await letPicturesGo(page);
  await expect(page.getByText("Loading…")).toHaveCount(0);
  await expect(source(page)).toHaveText("Canvas");

  // A project that is damaged stops nothing.
  await holdPictures(page);
  await fileInput(page).setInputFiles("public/test-assets/image/lenna.png");
  await expect.poll(() => heldPictures(page)).toBeGreaterThan(0);
  await fileInput(page).setInputFiles({
    name: "bad.ditherer",
    mimeType: "",
    buffer: Buffer.from("not a project"),
  });
  await status(page, "That project file is damaged");
  await letPicturesGo(page);
  await expect(source(page)).toHaveText("lenna.png");
  await expect(page.getByText("Loading…")).toHaveCount(0);
});

test("in a project nothing is lost to a click on another picture, and the last click wins", async ({
  page,
}) => {
  await openApp(page);
  await runCommand(page, "Projects");
  const projects = page.getByRole("dialog", { name: "Projects" });
  await projects.getByRole("textbox", { name: "Name of the project" }).fill("Night");
  await projects.getByRole("button", { name: "Save", exact: true }).click();
  await expect(projects.getByRole("status")).toHaveText("Saved “Night”.");
  await page.keyboard.press("Escape");
  await fileInput(page).setInputFiles("public/test-assets/image/lenna.png");
  await expect(source(page)).toHaveText("lenna.png");
  const pictures = page.getByRole("group", { name: "Pictures" }).getByRole("button");
  const go = (name: string) => pictures.filter({ hasText: name }).click();

  // What is drawn has to stay on its own picture.
  await page.getByRole("button", { name: "Remove Floyd-Steinberg" }).click();
  await holdPictures(page);
  await fileInput(page).setInputFiles("public/test-assets/image/airplane.png");
  await expect.poll(() => heldPictures(page)).toBeGreaterThan(0);
  await go("pepper.png");
  await letPicturesGo(page);
  await expect(source(page)).toHaveText("pepper.png");
  await expect(pictures).toHaveText(["pepper.png", "lenna.png", "airplane.png"]);
  await expectSteps(page, ["Floyd-Steinberg"]);

  await holdPictures(page);
  await go("lenna.png");
  await expect.poll(() => heldPictures(page)).toBeGreaterThan(0);
  await go("airplane.png");
  await letPicturesGo(page);
  await expect(source(page)).toHaveText("airplane.png");
  await expect(pictures).toHaveCount(3);
});

test("a damaged file dropped while a picture opens mixes up no pictures", async ({ page }) => {
  await openApp(page);
  await runCommand(page, "Projects");
  const projects = page.getByRole("dialog", { name: "Projects" });
  await projects.getByRole("textbox", { name: "Name of the project" }).fill("Night");
  await projects.getByRole("button", { name: "Save", exact: true }).click();
  await expect(projects.getByRole("status")).toHaveText("Saved “Night”.");
  await page.keyboard.press("Escape");
  await fileInput(page).setInputFiles("public/test-assets/image/lenna.png");
  await expect(source(page)).toHaveText("lenna.png");
  const pictures = page.getByRole("group", { name: "Pictures" }).getByRole("button");
  const go = (name: string) => pictures.filter({ hasText: name }).click();

  await holdPictures(page);
  // Finding out whether a file is a picture goes on. Only opening it waits.
  await page.evaluate(() => {
    const own = HTMLImageElement.prototype;
    const { heldPictures: held } = window as unknown as { heldPictures: (() => void)[] };
    own.decode = async function look(this: HTMLImageElement) {
      held.pop()?.();
      await new Promise<void>((resolve, reject) => {
        this.addEventListener("load", () => resolve());
        this.addEventListener("error", () => reject(new Error("no picture")));
      });
    };
  });
  await go("pepper.png");
  await expect.poll(() => heldPictures(page)).toBe(1);
  await fileInput(page).setInputFiles({
    name: "broken.png",
    mimeType: "image/png",
    buffer: Buffer.from("no picture"),
  });
  await expect(page.getByText("Could not open that file")).toBeVisible();
  await letPicturesGo(page);
  await expect(source(page)).toHaveText("pepper.png");
  await expect(pictures.and(page.locator('[aria-pressed="true"]'))).toHaveText("pepper.png");
  await page.getByRole("button", { name: "Remove Floyd-Steinberg" }).click();
  await go("lenna.png");
  await expectSteps(page, ["Floyd-Steinberg"]);
  await go("pepper.png");
  await expect(source(page)).toHaveText("pepper.png");
  await expectSteps(page, []);
  await expect(pictures).toHaveText(["pepper.png", "lenna.png"]);
});
