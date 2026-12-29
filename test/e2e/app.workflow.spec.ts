import { expect } from "@playwright/test";
import {
  addButton,
  canvasPixels,
  chain,
  closeMenu,
  commandRow,
  menu,
  expectCommandValue,
  expectDrawn,
  expectSteps,
  openApp,
  openReplace,
  pickFilter,
  result,
  runCommand,
  setScale,
  settleEdit,
  settleMotion,
  step,
  stepAction,
  stepNames,
  stepOff,
  stepSettings,
  test,
  installClock,
} from "./app";

test.setTimeout(60_000);

test("source and output settings change the result", async ({ page }) => {
  await openApp(page);
  const size = () =>
    result(page).evaluate((canvas: HTMLCanvasElement) => [canvas.width, canvas.height]);
  const [width, height] = await size();

  await setScale(page, "Input scale", "0.5×");
  await expect.poll(size).toEqual([width / 2, height / 2]);
  await setScale(page, "Output scale", "2×");
  await expect.poll(size).toEqual([width, height]);
  for (const scaling of ["Auto", "Pixelated"]) {
    await runCommand(page, "Scaling", scaling);
    await expectCommandValue(page, "Processing", "Scaling", scaling);
  }

  const color = await canvasPixels(result(page));
  await runCommand(page, "Gamma-correct");
  await closeMenu(page);
  await expect.poll(() => canvasPixels(result(page))).not.toBe(color);

  await runCommand(page, "Grayscale");
  const isGray = () =>
    result(page).evaluate((canvas: HTMLCanvasElement) => {
      const { data } = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
      return data.every((value, index) => index % 4 === 3 || value === data[index - (index % 4)]);
    });
  await expect.poll(isGray).toBe(true);
  await expectCommandValue(page, "Processing", "Grayscale", "On");
});

test("undo and redo cover settings and chain edits", async ({ page }) => {
  await installClock(page);
  await openApp(page);
  await runCommand(page, "Grayscale");
  await expect(await commandRow(page, "Processing", "Grayscale")).toContainText("On");
  await runCommand(page, "Undo");
  await expectCommandValue(page, "Processing", "Grayscale", "Off");
  await runCommand(page, "Redo");
  await expectCommandValue(page, "Processing", "Grayscale", "On");

  await runCommand(page, "Invert");
  await expectSteps(page, ["Floyd-Steinberg", "Invert"]);
  await page.keyboard.press("Control+z");
  await expectSteps(page, ["Floyd-Steinberg"]);
  await page.keyboard.press("Control+Shift+z");
  await expectSteps(page, ["Floyd-Steinberg", "Invert"]);

  // Undone before the edit has settled into a step of its own.
  const serpentine = stepSettings(page, "Floyd-Steinberg").getByRole("switch").first();
  await expect(serpentine).toBeChecked();
  await settleEdit(page);
  await serpentine.click();
  await page.keyboard.press("Control+z");
  await expect(serpentine).toBeChecked();
  await expectSteps(page, ["Floyd-Steinberg", "Invert"]);
  await page.keyboard.press("Control+Shift+z");
  await expect(serpentine).not.toBeChecked();
});

test("a step can be turned off, re-rolled, reset, duplicated, replaced and removed", async ({
  page,
}) => {
  await openApp(page);
  await runCommand(page, "Posterize");
  await expectSteps(page, ["Floyd-Steinberg", "Posterize"]);
  const levels = stepSettings(page, "Posterize").getByRole("spinbutton").first();
  const initial = await levels.inputValue();

  await stepAction(page, "Posterize", "Turn off");
  await expect(stepOff(page, "Posterize")).toBeVisible();
  await stepAction(page, "Posterize", "Turn on");
  await expect(step(page, "Posterize")).toBeVisible();

  await expect
    .poll(async () => {
      await stepAction(page, "Posterize", "Randomize settings");
      return levels.inputValue();
    })
    .not.toBe(initial);
  await stepAction(page, "Posterize", "Reset settings");
  await expect(levels).toHaveValue(initial);

  await stepAction(page, "Posterize", "Preview");
  await page.getByRole("menuitem", { name: "Pin preview" }).click();
  await expectDrawn(page.getByRole("img", { name: "The image after Posterize" }));

  await stepAction(page, "Posterize", "Duplicate");
  await expectSteps(page, ["Floyd-Steinberg", "Posterize", "Posterize"]);
  await openReplace(page, "Posterize");
  await pickFilter(page, "Invert");
  await expect
    .poll(async () => (await stepNames(page)).toSorted())
    .toEqual(["Floyd-Steinberg", "Invert", "Posterize"]);
  await page.getByRole("button", { name: "Remove Invert", exact: true }).click();
  await expectSteps(page, ["Floyd-Steinberg", "Posterize"]);
});

test("turning a step off takes its effect out of the result", async ({ page }) => {
  await openApp(page);
  // The top left pixel, before and after inversion.
  const corner = () =>
    result(page).evaluate((canvas: HTMLCanvasElement) =>
      Array.from(canvas.getContext("2d")!.getImageData(0, 0, 1, 1).data.slice(0, 3)),
    );
  const plain = await corner();
  const inverted = plain.map((channel) => 255 - channel);
  await runCommand(page, "Invert");
  await expect.poll(corner).toEqual(inverted);
  await stepAction(page, "Invert", "Turn off");
  await expect(stepOff(page, "Invert")).toBeVisible();
  await expect.poll(corner).toEqual(plain);
  await stepAction(page, "Invert", "Turn on");
  await expect.poll(corner).toEqual(inverted);
});

test("steps can be reordered by dragging and from the More menu", async ({ page }) => {
  await openApp(page);
  await runCommand(page, "Invert");
  await runCommand(page, "Posterize");
  await expectSteps(page, ["Floyd-Steinberg", "Invert", "Posterize"]);
  await step(page, "Posterize").dragTo(step(page, "Floyd-Steinberg"));
  await expectSteps(page, ["Posterize", "Floyd-Steinberg", "Invert"]);
  await stepAction(page, "Posterize", "Move down");
  await expectSteps(page, ["Floyd-Steinberg", "Posterize", "Invert"]);
});

test("a step below open settings lands where it is dropped", async ({ page }) => {
  await openApp(page);
  await page.getByRole("button", { name: "Compact", exact: true }).click();
  for (const name of ["Posterize", "Bloom", "Invert"]) await runCommand(page, name);
  await step(page, "Floyd-Steinberg").click();
  await expect(stepSettings(page, "Floyd-Steinberg")).toBeVisible();
  const pick = async (name: string) => {
    await step(page, name).scrollIntoViewIfNeeded();
    const box = (await step(page, name).boundingBox())!;
    const at = { x: box.x + 20, y: box.y + box.height / 2 };
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    return at;
  };
  const lifted = chain(page).locator("[data-lifted]");

  // Lifting hides the settings, but the row stays under the pointer.
  const still = await pick("Posterize");
  await page.mouse.move(still.x, still.y + 6, { steps: 2 });
  await expect(lifted).toHaveCount(1);
  await page.mouse.up();
  await expect(lifted).toHaveCount(0);
  await expectSteps(page, ["Floyd-Steinberg", "Posterize", "Bloom", "Invert"]);

  const down = await pick("Posterize");
  await page.mouse.move(down.x, down.y + 42, { steps: 5 });
  await page.mouse.up();
  await expectSteps(page, ["Floyd-Steinberg", "Bloom", "Posterize", "Invert"]);
});

test("the chain keeps its place when another step opens, and does not replay on a drop", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 420 });
  await openApp(page);
  await page.getByRole("button", { name: "Compact", exact: true }).click();
  for (const name of ["Posterize", "Bloom", "Invert"]) await runCommand(page, name);
  await step(page, "Floyd-Steinberg").click();
  await expect(stepSettings(page, "Floyd-Steinberg")).toBeVisible();
  const scrolled = () =>
    chain(page).evaluate((node) => {
      let box: HTMLElement | null = node as HTMLElement;
      while (box && box.scrollHeight <= box.clientHeight) box = box.parentElement;
      return box?.scrollTop ?? 0;
    });
  await step(page, "Invert").scrollIntoViewIfNeeded();
  expect(await scrolled()).toBeGreaterThan(0);

  // Escape puts the row and the scroll position back.
  const before = await scrolled();
  await settleMotion(page);
  await page.evaluate(() => {
    const seen = Object.assign(window, { entrances: 0 });
    document.addEventListener("animationstart", ({ target }) => {
      // Names glitch under the pointer.
      if (!(target as Element).closest("[aria-keyshortcuts]")) seen.entrances += 1;
    });
  });
  const box = (await step(page, "Invert").boundingBox())!;
  await page.mouse.move(box.x + 20, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 20, box.y + box.height / 2 - 20, { steps: 4 });
  await expect(chain(page).locator("[data-lifted]")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(chain(page).locator("[data-lifted]")).toHaveCount(0);
  expect(await scrolled()).toBeCloseTo(before, 0);
  expect(await page.evaluate(() => (window as unknown as { entrances: number }).entrances)).toBe(0);
});

test("a filter that did not run again keeps its last time", async ({ page }) => {
  await openApp(page);
  await expect(chain(page)).not.toContainText(/\d+ ms (WebGPU|GL|WASM|JS)\b/);
  await runCommand(page, "Show filter timings");
  await closeMenu(page);
  await runCommand(page, "Halftone");
  const first = chain(page).getByRole("listitem").first();
  // The second time shows only once both have run, so the first is settled.
  await expect(chain(page).getByRole("listitem").filter({ hasText: "Halftone" })).toContainText(
    /\d+ ms/,
  );
  await expect(first).toContainText(/\d+ ms (WASM|GL)/);
  const time = (await first.textContent())!.match(/\d+ ms \w+/)![0];
  const drawn = await canvasPixels(result(page));
  await stepSettings(page, "Halftone").getByRole("slider").first().press("ArrowRight");
  await expect.poll(() => canvasPixels(result(page))).not.toEqual(drawn);
  await expect(first).toContainText(time);

  // A time label must leave the filter name tappable on a narrow phone.
  await page.setViewportSize({ width: 320, height: 740 });
  const name = first.locator("button[aria-keyshortcuts]").first();
  await expect.poll(() => name.evaluate((button) => button.clientWidth)).toBeGreaterThanOrEqual(44);
});

test("pressing in a step's menu does not drag the step", async ({ page }) => {
  await openApp(page);
  await runCommand(page, "Posterize");
  await page.getByRole("button", { name: "More actions for Posterize" }).click();
  const item = (await page.getByRole("menuitem", { name: "Turn off" }).boundingBox())!;
  await page.mouse.move(item.x + 20, item.y + 8);
  await page.mouse.down();
  await page.mouse.move(item.x + 28, item.y + 14, { steps: 4 });
  await page.mouse.up();
  await expect(stepOff(page, "Posterize")).toBeVisible();
  await expectSteps(page, ["Floyd-Steinberg", "Posterize"]);
});

test("a dragged step can be put back with Escape, and dropping it does not press it", async ({
  page,
}) => {
  await openApp(page);
  await runCommand(page, "Posterize");
  const lifted = chain(page).locator("[data-lifted]");
  const from = (await step(page, "Floyd-Steinberg").boundingBox())!;
  const to = (await step(page, "Posterize").boundingBox())!;
  const drag = async () => {
    await page.mouse.move(from.x + 20, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + 20, to.y + to.height / 2, { steps: 5 });
    await expect(lifted).toHaveCount(1);
  };

  await drag();
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(lifted).toHaveCount(0);
  await expectSteps(page, ["Floyd-Steinberg", "Posterize"]);
  await expect(stepSettings(page, "Posterize")).toBeVisible();

  await drag();
  await page.mouse.up();
  await expectSteps(page, ["Posterize", "Floyd-Steinberg"]);
  // Posterize was open, and still is: the drop was not a click on the other step.
  await expect(stepSettings(page, "Posterize")).toBeVisible();
});

test("random looks, chains and filters replace or extend the chain", async ({ page }) => {
  await openApp(page);
  for (const command of ["Random look", "Random chain"]) {
    const before = await stepNames(page);
    // A random pick may repeat, so allow another try.
    await expect
      .poll(async () => {
        await runCommand(page, command);
        return stepNames(page);
      })
      .not.toEqual(before);
    await closeMenu(page);
  }
  await page.getByRole("button", { name: "Add a random filter" }).click();
  const names = await stepNames(page);
  await addButton(page).click();
  await page.getByRole("option", { name: "Random filter" }).click();
  await expect(chain(page).getByRole("listitem")).toHaveCount(names.length + 1);
  expect((await stepNames(page)).slice(0, names.length)).toEqual(names);
});

test("chains cycle at a chosen interval until stopped", async ({ page }) => {
  await openApp(page);
  await runCommand(page, "Cycle random chains");
  const dialog = page.getByRole("dialog", { name: "Cycle random chains" });
  const seconds = dialog.getByRole("textbox", { name: "Seconds between chains" });
  await seconds.fill("0");
  await expect(seconds).toHaveAttribute("aria-invalid", "true");
  await expect(dialog.getByRole("button", { name: "Start" })).toBeDisabled();
  await seconds.fill("1.5");
  await dialog.getByRole("button", { name: "Start" }).click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => stepNames(page)).not.toEqual(["Floyd-Steinberg"]);

  await runCommand(page, "Cycle random chains");
  await expect(seconds).toHaveValue("1.5");
  await dialog.getByRole("button", { name: "Stop" }).click();
  await expectCommandValue(page, "Looks", "Cycle random chains", "Off");

  // The whole run is one step.
  await runCommand(page, "Undo");
  await closeMenu(page);
  await expectSteps(page, ["Floyd-Steinberg"]);
});

test("with automatic apply off, edits wait for Apply", async ({ page }) => {
  await openApp(page);
  await runCommand(page, "Apply automatically");
  await closeMenu(page);
  const apply = page.getByRole("button", { name: "Apply", exact: true });
  await expect(apply).toHaveCount(0);
  const before = await canvasPixels(result(page));
  await runCommand(page, "Invert");
  await expect(apply).toBeVisible();
  expect(await canvasPixels(result(page))).toBe(before);
  await apply.click();
  await expect.poll(() => canvasPixels(result(page))).not.toBe(before);
  await expect(apply).toHaveCount(0);
});

test("acceleration settings persist and filters run with acceleration off", async ({ page }) => {
  await openApp(page);
  await runCommand(page, "Theme");
  const settings = page.getByRole("dialog", { name: "Settings", exact: true });
  const gpu = settings.getByRole("switch", { name: "WebGPU acceleration", exact: true });
  await expect(gpu).toBeChecked();
  await gpu.click();
  await expect(gpu).not.toBeChecked();
  await settings.getByRole("button", { name: "Close" }).click();
  for (const backend of ["WASM acceleration", "WebGL acceleration"]) {
    await runCommand(page, backend);
    await expectCommandValue(page, "Settings", backend, "Off");
  }
  await page.reload();
  await expectDrawn(result(page));
  for (const backend of ["WebGPU acceleration", "WASM acceleration", "WebGL acceleration"])
    await expectCommandValue(page, "Settings", backend, "Off");
  const before = await canvasPixels(result(page));
  await runCommand(page, "Invert");
  await expect.poll(() => canvasPixels(result(page))).not.toBe(before);
  await expectDrawn(result(page));
});

test("typed numbers change the input scale", async ({ page }) => {
  await openApp(page);

  await runCommand(page, "Input scale");
  const entry = menu(page).getByRole("textbox", { name: "Input scale value" });
  await entry.fill("0.333");
  await entry.press("Enter");
  await expect
    .poll(() => result(page).evaluate((canvas: HTMLCanvasElement) => canvas.width))
    .toBe(85);
});

test("a look's filters open in the filter list", async ({ page }) => {
  await openApp(page);
  await runCommand(page, "Browse looks");
  const looks = page.getByRole("dialog");
  const step = looks.getByRole("list", { name: "Filters" }).getByRole("button").first();
  const name = (await step.textContent())!;
  await step.click();
  await expect(looks.getByRole("heading", { level: 2, name, exact: true })).toBeVisible();
  await expect(looks.getByRole("button", { name: "Add to chain" })).toBeVisible();
});

test("undo on a single filter keeps its pinned preview", async ({ page }) => {
  await openApp(page);
  await stepAction(page, "Floyd-Steinberg", "Preview");
  await page.getByRole("menuitem", { name: "Pin preview" }).click();
  const pinned = page.getByRole("img", { name: "The image after Floyd-Steinberg" });
  await expectDrawn(pinned);
  await stepAction(page, "Floyd-Steinberg", "Randomize settings");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(pinned).toBeVisible();
});
