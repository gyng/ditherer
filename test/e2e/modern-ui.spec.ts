import { expect, type Page } from "@playwright/test";
import {
  addButton,
  canvasPixels,
  closeMenu,
  commandRow,
  DESKTOP,
  expectAccessible,
  expectDrawn,
  expectNoSidewaysScroll,
  expectSteps,
  filterSearch,
  loadLook,
  menu,
  menuSearch,
  openApp,
  openMenu,
  openReplace,
  original,
  PHONE,
  pickFilter,
  result,
  runCommand,
  source,
  stepSettings,
  test,
} from "./app";

const html = "html";

const pickTheme = async (page: Page, label: string) => {
  await runCommand(page, "Theme");
  const settings = page.getByRole("dialog", { name: "Settings", exact: true });
  await settings.getByRole("radio", { name: label, exact: true }).check();
  await settings.getByRole("button", { name: "Close" }).click();
  await expect(settings).toHaveCount(0);
};

test.describe("themes", () => {
  for (const [label, theme, skin] of [
    ["Windows 98 Classic", "default", "win98"],
    ["Windows XP", "xp", "xp"],
    ["Windows 7 Aero", "aero", "aero"],
    ["Aqua Blue", "aqua-blue", "aqua"],
    ["Solarized Dark", "dark-solarized", "modern"],
  ]) {
    test(`${label} keeps the same layout and survives a reload`, async ({ page }) => {
      await openApp(page);
      await expect(page.locator(html)).toHaveAttribute("data-skin", "modern");
      await runCommand(page, "Clear chain");
      await runCommand(page, "Invert");
      await expectSteps(page, ["Invert"]);
      const shell = await page.locator("body").ariaSnapshot();

      const expectSameLayout = async () => {
        await expect(page.locator(html)).toHaveAttribute("data-skin", skin);
        await expect(page.locator(html)).toHaveAttribute("data-theme", theme);
        expect(await page.locator("body").ariaSnapshot()).toBe(shell);
        const stage = (await page.getByRole("main").boundingBox())!;
        const column = (await page.getByRole("complementary").boundingBox())!;
        const line = (await page.getByRole("contentinfo").boundingBox())!;
        expect(stage.x + stage.width).toBeLessThanOrEqual(column.x);
        expect(stage.y + stage.height).toBeLessThanOrEqual(line.y);
        expect(column.y + column.height).toBeLessThanOrEqual(line.y);
        await expect(result(page)).toBeInViewport();
        await expectDrawn(result(page));
        await expectDrawn(original(page));
      };

      await pickTheme(page, label);
      await expectSameLayout();

      await page.reload();
      await expect(source(page)).toHaveText("pepper.png");
      await expectDrawn(result(page));
      await expect(page.locator("#boot")).toHaveCount(0);
      await expectSameLayout();

      await pickTheme(page, "System");
      await expect(page.locator(html)).toHaveAttribute("data-skin", "modern");
      await expectDrawn(result(page));
    });
  }
});

test.describe("menu", () => {
  test("opens from the keyboard, but not while typing", async ({ page }) => {
    await openApp(page);
    await page.keyboard.press("/");
    await expect(menuSearch(page)).toBeFocused();
    await closeMenu(page);
    await expect(page.getByRole("button", { name: "Menu", exact: true })).toBeFocused();
    await addButton(page).click();
    await filterSearch(page).press("/");
    await expect(filterSearch(page)).toHaveValue("/");
    await expect(menu(page)).toHaveCount(0);
  });

  test("can be browsed by group, and searched, with the keyboard alone", async ({ page }) => {
    await openApp(page);
    await page.keyboard.press("/");
    await expect(menu(page).getByRole("option", { selected: true })).toHaveText("File");
    await page.keyboard.press("Enter");
    await expect(menu(page).getByRole("option", { name: /^Example image/ })).toBeVisible();
    await page.keyboard.press("Backspace");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect(menu(page).getByRole("option", { name: /^Add a branch/ })).toBeVisible();
    await page.keyboard.press("Backspace");
    await expect(menu(page).getByRole("option", { name: "Looks", exact: true })).toBeVisible();

    await menuSearch(page).fill("no command can match this");
    await expect(menu(page)).toContainText("Nothing matches");

    await menuSearch(page).fill("invert");
    await page.keyboard.press("Enter");
    await expect(menu(page)).toHaveCount(0);
    await expectSteps(page, ["Floyd-Steinberg", "Invert"]);
  });

  test("stays above the image and takes pointer input", async ({ page }) => {
    await openApp(page);
    await openMenu(page);
    const covered = await menu(page).evaluate((node) => {
      const { left, top, width, height } = node.getBoundingClientRect();
      return [0.1, 0.5, 0.9].flatMap((x) =>
        [0.1, 0.5, 0.9].filter(
          (y) => !node.contains(document.elementFromPoint(left + width * x, top + height * y)),
        ),
      );
    });
    expect(covered).toEqual([]);
  });

  test("shows whether WebMCP is available and how to turn it on", async ({ page }) => {
    await page.addInitScript(() => {
      for (const target of [Document.prototype, Navigator.prototype]) {
        Object.defineProperty(target, "modelContext", { value: undefined, configurable: true });
      }
    });
    await openApp(page);
    await expect(await commandRow(page, "Settings", "WebMCP")).toContainText("Unavailable");
    await runCommand(page, "WebMCP");
    await expect(page.getByRole("dialog", { name: "WebMCP" })).toContainText(
      "chrome://flags/#enable-webmcp-testing",
    );
    const help = page.getByRole("dialog", { name: "WebMCP", exact: true });
    await help.getByRole("button", { name: "Close" }).click();
    await page.setViewportSize(PHONE);
    for (const name of ["Settings", "Live"]) {
      if (name === "Settings") await runCommand(page, "Theme");
      else await page.keyboard.press("Shift+J");
      const panel = page.getByRole("dialog", { name, exact: true });
      if (name === "Live") await panel.getByRole("tab", { name: "Setup" }).click();
      const access = panel.getByRole("switch", { name: "WebMCP" });
      await expect(access).toBeDisabled();
      await expect(access).not.toBeChecked();
      await expect(panel.getByText("Off · Unavailable in this browser")).toBeVisible();
      if (name === "Settings") {
        await panel.getByRole("button", { name: "About WebMCP" }).click();
      } else {
        const info = panel.getByRole("button", { name: "WebMCP", exact: true });
        await expect(info.locator('[data-icon="info"]')).toBeVisible();
        const target = (await info.boundingBox())!;
        expect(Math.min(target.width, target.height)).toBeGreaterThanOrEqual(44);
        await info.press("Enter");
        const guide = page.getByRole("dialog", { name: "About WebMCP" });
        await expect(guide).toContainText("without sound");
        await expect(guide).toContainText("Take over");
        await expect(access).toBeDisabled();
        await guide.getByRole("button", { name: "Full WebMCP help" }).click();
      }
      await expect(help).toContainText("chrome://flags/#enable-webmcp-testing");
      await help.getByRole("button", { name: "Close" }).click();
      await expect(help).toHaveCount(0);
    }
  });
});

test.describe("automated WCAG checks", () => {
  test.setTimeout(90_000);

  const themes = [
    ["modern-light", ["Browse looks", "Audio mixer", "Slideshow", "Save as a look"]],
    ["modern-dark", ["Browse looks", "Audio mixer", "Slideshow", "Save as a look"]],
    ["default", []],
    ["aqua-blue", []],
    ["dark-grey", ["Theme"]],
    ["dark-gruvbox", ["Theme"]],
    ["light-solarized", ["Theme"]],
    ["xp", []],
    ["aero", []],
  ] as const;

  for (const [theme, extraDialogs] of themes) {
    for (const [device, viewport] of [
      ["desktop", DESKTOP],
      ["phone", PHONE],
    ] as const) {
      test(`${theme} on ${device}`, async ({ page }) => {
        await page.addInitScript(
          (value) => localStorage.setItem("ditherer-theme", value),
          theme as string,
        );
        await page.setViewportSize(viewport);
        await openApp(page);
        const check = async (screen: string) => {
          await expectAccessible(page, screen);
          await expectNoSidewaysScroll(page, screen);
        };
        await check("main");
        await openMenu(page);
        await check("menu");
        await closeMenu(page);
        for (const command of ["Export image or video", ...extraDialogs]) {
          await runCommand(page, command);
          await expect(page.getByRole("dialog")).toBeVisible();
          await check(command);
          await page.keyboard.press("Escape");
          await expect(page.getByRole("dialog")).toHaveCount(0);
        }
        if (extraDialogs.length > 0) {
          await addButton(page).click();
          await expect(filterSearch(page)).toBeFocused();
          await check("filter list");
        }
      });
    }
  }
});

test("filter fades are opt-in and skip parameter edits and reduced motion", async ({ page }) => {
  await openApp(page);
  const cover = page.locator('canvas[aria-label="Result"] + canvas');
  await expect(cover).toHaveJSProperty("width", 0);
  // The cover has a width only while it dissolves. It starts as the old picture and gets holes.
  const seen = await cover.evaluateHandle((cover: HTMLCanvasElement) => {
    const seen = { covers: 0, firstCover: "", sawHoles: false };
    const look = () => {
      if (cover.width === 0) return;
      const { data } = cover.getContext("2d")!.getImageData(0, 0, cover.width, cover.height);
      let clear = 0;
      for (let i = 3; i < data.length; i += 4) if (data[i] === 0) clear += 1;
      if (clear > 0 && clear < data.length / 4) seen.sawHoles = true;
      requestAnimationFrame(look);
    };
    new MutationObserver(() => {
      if (cover.width === 0) return;
      seen.covers += 1;
      if (seen.covers > 1) return;
      seen.firstCover = cover.toDataURL();
      look();
    }).observe(cover, { attributes: true });
    return seen;
  });
  const covers = () => seen.evaluate((state) => state.covers);
  const pixels = () => canvasPixels(result(page));
  const expectInstant = async (edit: () => Promise<void>) => {
    const before = await pixels();
    const count = await covers();
    await edit();
    await expect.poll(pixels).not.toBe(before);
    expect(await covers()).toBe(count);
  };

  await expectInstant(() => runCommand(page, "Invert"));
  await openReplace(page, "Invert");
  await expectInstant(() => pickFilter(page, "Brightness/Contrast"));
  const brightness = stepSettings(page, "Brightness/Contrast").getByRole("slider", {
    name: "Brightness",
    exact: true,
  });
  await expectInstant(() => brightness.press("ArrowRight"));

  await runCommand(page, "Theme");
  const settings = page.getByRole("dialog", { name: "Settings", exact: true });
  const fade = settings.getByRole("switch", { name: "Fade between filters" });
  await expect(fade).not.toBeChecked();
  await fade.click();
  await settings.getByRole("button", { name: "Close" }).click();
  await expectInstant(() => brightness.press("ArrowLeft"));

  const previous = await pixels();
  // A pause longer than the fade skips to its end, so let time pass by frames.
  await page.evaluate(() => {
    const frame = window.requestAnimationFrame.bind(window);
    let time = performance.now();
    const tick = () => {
      time += 16;
      frame(tick);
    };
    frame(tick);
    performance.now = () => time;
    window.requestAnimationFrame = (callback) => frame(() => callback(time));
  });
  await loadLook(page, "Amber Terminal");
  await expect.poll(covers).toBeGreaterThan(0);
  await expect(cover).toHaveJSProperty("width", 0);
  expect(await seen.evaluate((state, old) => state.firstCover === old, previous)).toBe(true);
  expect(await seen.evaluate((state) => state.sawHoles)).toBe(true);

  await page.emulateMedia({ reducedMotion: "reduce" });
  await expectInstant(() => runCommand(page, "Invert"));
});

test("filter fade is a browser preference", async ({ page }) => {
  await openApp(page);
  await runCommand(page, "Fade between filters");
  await page.reload();
  await expectDrawn(result(page));
  await openMenu(page);
  await menu(page).getByRole("option", { name: "Settings", exact: true }).click();
  const fade = page.getByRole("switch", { name: "Fade between filters" });
  await expect(fade).toBeInViewport();
  await expect(fade).toBeChecked();
  await page.keyboard.press("Escape");
  await runCommand(page, "Theme");
  await expect(page.getByRole("radio", { checked: true })).toBeFocused();
});

test("the command bar runs filters, navigates choices and hands focus to the next dialog", async ({
  page,
}) => {
  await openApp(page);
  const bar = page.getByRole("dialog", { name: "Command bar" });
  const search = bar.getByRole("combobox");
  const opener = page.getByRole("button", { name: "Menu", exact: true });
  await opener.focus();
  await page.keyboard.press("Meta+k");
  await expect(search).toBeFocused();
  await expectAccessible(page, "Command bar");
  await search.press("ArrowDown");
  await expect(bar.getByRole("option", { selected: true })).toContainText("Replace filter");
  await search.press("Escape");
  await expect(opener).toBeFocused();
  await page.keyboard.press("Control+k");
  await search.fill("invert");
  await search.press("Enter");
  await expect(bar).toHaveCount(0);
  await expectSteps(page, ["Floyd-Steinberg", "Invert"]);
  await page.keyboard.press("Control+k");
  await search.fill("Example image");
  await search.press("Enter");
  await expect(bar.getByRole("option", { name: /lenna.png/ })).toBeVisible();
  await search.press("Backspace");
  await search.fill("Add filter");
  await search.press("Enter");
  await expect(filterSearch(page)).toBeFocused();
});

test("the command bar is reachable through the phone menu", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await openApp(page);
  const search = page.getByRole("dialog", { name: "Command bar" }).getByRole("combobox");
  await runCommand(page, "Command bar");
  await expect(search).toBeFocused();
  await expectNoSidewaysScroll(page, "Command bar");
  await search.fill("Projects");
  await search.press("Enter");
  await expect(page.getByRole("dialog", { name: "Projects" })).toBeVisible();
});

test("Settings and View share filter list preferences", async ({ page }) => {
  await openApp(page);
  await page.keyboard.press("ControlOrMeta+,");
  const settings = page.getByRole("dialog", { name: "Settings" });
  const numbers = settings.getByRole("switch", { name: "Show filter numbers" });
  await numbers.click();
  await expect(numbers).toBeChecked();
  await page.keyboard.press("Escape");
  const row = await commandRow(page, "View", "Show filter numbers");
  await expect(row).toContainText("On");
  await row.click();
  await closeMenu(page);
  await page.keyboard.press("ControlOrMeta+,");
  await expect(numbers).not.toBeChecked();
});

test("the wide menu keeps the file name and direct project actions reachable", async ({ page }) => {
  await page.setViewportSize({ width: 1500, height: 850 });
  await openApp(page);
  await expect(source(page)).toBeInViewport();
  await expect(page.getByRole("button", { name: "Menu", exact: true })).toBeInViewport({
    ratio: 1,
  });
  const footer = page.locator('[data-part="bar"]');
  await expect(
    footer.getByRole("button", { name: /^(File|Edit|Looks|Help|Share|Slideshow)$/ }),
  ).toHaveCount(0);
  await footer.getByRole("button", { name: "Projects", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Projects" })).toBeVisible();
});
