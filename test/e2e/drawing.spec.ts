import { expect, type Page } from "@playwright/test";
import {
  addButton,
  canvasPixels,
  choose,
  expectAccessible,
  expectCommandValue,
  fileInput,
  openApp,
  original,
  pickFilter,
  result,
  runCommand,
  setSlider,
  settledPixels,
  test,
} from "./app";

test.setTimeout(60_000);

const surface = (page: Page) => page.locator("[data-draws]");
const layers = (page: Page) =>
  page.getByRole("list", { name: "Layers, from the top" }).getByRole("listitem");

const newCanvas = async (page: Page, size: RegExp) => {
  // Until the new one is there, strokes would land on the picture from before.
  const width = () => result(page).evaluate((canvas: HTMLCanvasElement) => canvas.width);
  const before = await width();
  await page.keyboard.press("Shift+N");
  const dialog = page.getByRole("dialog", { name: "New canvas" });
  await dialog.getByRole("button", { name: size }).click();
  await dialog.getByRole("button", { name: "Create" }).click();
  await expect.poll(width).not.toBe(before);
  await expect(surface(page)).toBeVisible();
};

const draw = async (page: Page, ...places: [number, number][]) => {
  const box = (await surface(page).boundingBox())!;
  const [first, ...rest] = places.map(
    ([x, y]) => [box.x + box.width * x, box.y + box.height * y] as const,
  );
  await page.mouse.move(...first);
  await page.mouse.down();
  for (const place of rest) await page.mouse.move(...place, { steps: 4 });
  await page.mouse.up();
};

/** How often each color is in the result. */
const colors = (page: Page) =>
  result(page).evaluate((canvas: HTMLCanvasElement) => {
    const { data } = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
    const found: Record<string, number> = {};
    for (let i = 0; i < data.length; i += 4) {
      const color = [...data.slice(i, i + 4)].join();
      found[color] = (found[color] ?? 0) + 1;
    }
    return found;
  });
const RED = "255,59,48,255";
/** The drawings that are stored, by name, with how many pencil strokes they have. */
const kept = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<[string, number][]>((resolve) => {
        const request = indexedDB.open("ditherer");
        request.onsuccess = () => {
          const all = request.result.transaction("drawings").objectStore("drawings").getAll();
          all.onsuccess = () => {
            request.result.close();
            resolve(
              (all.result as { name: string; project: string }[])
                .map(({ name, project }): [string, number] => [
                  name,
                  project.split('"kind": "pencil"').length - 1,
                ])
                .sort(([, one], [, other]) => one - other),
            );
          };
        };
      }),
  );
const dot = (page: Page, column: number, row: number) =>
  draw(page, [(column + 0.5) / 32, (row + 0.5) / 32]);
const WHITE = "255,255,255,255";

test("pixel art: a new canvas, whole pixels, mirroring, and filling inside the lines", async ({
  page,
}) => {
  await openApp(page);
  await newCanvas(page, /^Tiny pixels/);
  await expect.poll(() => colors(page)).toEqual({ [WHITE]: 1024 });
  const at = (cell: number) => (cell + 0.5) / 32;

  await page.keyboard.press("m");
  await draw(page, [at(4), at(4)], [at(4), at(11)]);
  // Eight squares, and eight on the other side. None is half covered.
  await expect.poll(() => colors(page)).toEqual({ [RED]: 16, [WHITE]: 1008 });
  await page.keyboard.press("m");
  await draw(page, [at(4), at(4)], [at(27), at(4)]);
  await draw(page, [at(4), at(11)], [at(27), at(11)]);
  await expect.poll(async () => (await colors(page))[RED]).toBe(60);

  await page.keyboard.press("g");
  await draw(page, [at(15), at(8)]);
  await expect.poll(async () => (await colors(page))[RED]).toBe(24 * 8);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await colors(page))[RED]).toBe(60);
});

test("every brush shape paints, and the same again after undo and redo", async ({ page }) => {
  await openApp(page);
  await newCanvas(page, /^Large pixels/);
  await page.keyboard.press("b");
  const tools = page.getByRole("toolbar", { name: "Paint and text" });
  const shapes = page.getByRole("group", { name: "Brush shape" });
  let before = await canvasPixels(result(page));
  for (const [index, tip] of ["Soft", "Ink", "Chalk", "Watercolor", "Gouache", "Oil"].entries()) {
    await tools.getByRole("button", { name: "Brush settings" }).click();
    await shapes.getByRole("button", { name: tip, exact: true }).click();
    if (tip === "Oil") await expectAccessible(page, "brush settings");
    await page.keyboard.press("Escape");
    await expect(shapes).toHaveCount(0);
    await draw(page, [0.1, 0.1 + index * 0.14], [0.9, 0.15 + index * 0.14]);
    await expect.poll(() => canvasPixels(result(page)), tip).not.toBe(before);
    before = await canvasPixels(result(page));
  }
  // While the brush is moving its incremental preview can arrive before
  // the completed stroke. Undo and redo operate on the completed drawing.
  const all = await settledPixels(page);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(() => canvasPixels(result(page))).not.toBe(all);
  await page.getByRole("button", { name: "Redo", exact: true }).click();
  await expect.poll(() => canvasPixels(result(page))).toBe(all);
});

/** Pastes a red picture of this size, as from another app. */
const paste = (page: Page, side: number) =>
  page.evaluate(async (side) => {
    const canvas = Object.assign(document.createElement("canvas"), { width: side, height: side });
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#ff3b30";
    context.fillRect(0, 0, side, side);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve));
    const clipboardData = new DataTransfer();
    clipboardData.items.add(new File([blob!], "pasted.png", { type: "image/png" }));
    document.body.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true }));
  }, side);

test("a pasted picture opens, or becomes a layer while drawing", async ({ page }) => {
  await openApp(page);
  const before = await canvasPixels(original(page));
  await paste(page, 40);
  await expect.poll(() => canvasPixels(original(page))).not.toBe(before);
  await expect(page.getByRole("button", { name: /pasted-image|pasted\.png/ })).toBeVisible();

  await newCanvas(page, /^Tiny pixels/);
  await page
    .getByRole("navigation", { name: "Panels" })
    .getByRole("button", { name: "Layers", exact: true })
    .click();
  await paste(page, 16);
  await expect(layers(page)).toHaveText(["Image 1"]);
  await expect.poll(() => colors(page)).toEqual({ [RED]: 256, [WHITE]: 768 });
  await expect(page.getByRole("group", { name: "Image settings" })).toBeVisible();
  await expectAccessible(page, "a picture as a layer");
});

test("a custom processing shortcut survives reload and toggles the menu setting", async ({
  page,
}) => {
  await openApp(page);
  await page.keyboard.press("Shift+?");
  const dialog = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await dialog.getByRole("searchbox").fill("grayscale");
  await dialog.getByRole("button", { name: /^Grayscale:/ }).click();
  await page.keyboard.press("Shift+g");
  await page.keyboard.press("Escape");
  await page.reload();
  await expectCommandValue(page, "Processing", "Grayscale", "Off");
  await page.keyboard.press("Shift+g");
  await expectCommandValue(page, "Processing", "Grayscale", "On");
});

test("shortcuts: Export, and changing one in Settings", async ({ page }) => {
  await openApp(page);
  await page.keyboard.press("ControlOrMeta+s");
  await expect(page.getByRole("dialog", { name: "Export", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");

  await page.keyboard.press("Shift+?");
  const dialog = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(dialog).toBeVisible();
  await expectAccessible(page, "keyboard shortcuts");
  await dialog
    .getByRole("button", { name: "New canvas: ⇧N" })
    .or(dialog.getByRole("button", { name: "New canvas: Shift+N" }))
    .click();
  // One that is taken is given up by the other.
  await page.keyboard.press("b");
  await expect(dialog.getByRole("status")).toContainText("B from Brush");
  await dialog.getByRole("searchbox", { name: "Search shortcuts" }).fill("brush");
  await expect(
    dialog.getByRole("button", { name: "Brush: no shortcut", exact: true }),
  ).toBeVisible();
  await expect(dialog.getByRole("button", { name: /^Undo:/ })).toHaveCount(0);
  await dialog.getByRole("searchbox", { name: "Search shortcuts" }).fill("");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await page.keyboard.press("b");
  await expect(page.getByRole("dialog", { name: "New canvas" })).toBeVisible();
  await page.keyboard.press("Escape");

  await page.reload();
  await expect(page.getByRole("button", { name: "Paint and text", exact: true })).toBeVisible();
  await page.keyboard.press("b");
  await expect(page.getByRole("dialog", { name: "New canvas" })).toBeVisible();
});

test("the highlight of an area goes with it when it is undone under the mouse", async ({
  page,
}) => {
  await openApp(page);
  await page.getByRole("button", { name: "Paint and text", exact: true }).click();
  await page.keyboard.press("f");
  await draw(page, [0.3, 0.3], [0.6, 0.6]);
  await page
    .getByRole("navigation", { name: "Panels" })
    .getByRole("button", { name: "Layers", exact: true })
    .click();
  await layers(page).filter({ hasText: "Area 1" }).hover();
  await expect(page.locator('[data-pointed="true"]')).toHaveCount(1);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(layers(page).filter({ hasText: "Area 1" })).toHaveCount(0);
  await page.mouse.move(5, 400);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(layers(page).filter({ hasText: "Area 1" })).toHaveCount(1);
  await expect(page.locator('[data-pointed="true"]')).toHaveCount(0);
});

test("Filters shows the filters when Settings lies over them", async ({ page }) => {
  await openApp(page);
  await page.keyboard.press("ControlOrMeta+,");
  await expect(page.getByRole("dialog", { name: "Settings" })).toBeVisible();
  await page
    .getByRole("navigation", { name: "Panels" })
    .getByRole("button", { name: "Filters", exact: true })
    .click();
  await expect(page.getByRole("dialog", { name: "Settings" })).toHaveCount(0);
  await expect(page.getByRole("complementary", { name: "Filters" })).toBeVisible();
});

test("a drawing comes back after a reload, and is offered on a later visit", async ({
  page,
  context,
}) => {
  await openApp(page);
  await newCanvas(page, /^Tiny pixels/);
  await page
    .getByRole("navigation", { name: "Panels" })
    .getByRole("button", { name: "Layers", exact: true })
    .click();
  await paste(page, 16);
  await expect(layers(page)).toHaveText(["Image 1"]);
  await page.keyboard.press("p");
  await draw(page, [0.05, 0.05], [0.95, 0.05]);
  await expect.poll(async () => (await colors(page))[RED]).toBe(256 + 30);
  await expect.poll(() => kept(page)).toEqual([["Canvas", 1]]);

  await page.reload();
  await expect.poll(async () => (await colors(page))[RED]).toBe(256 + 30);
  await expect(page.getByRole("complementary", { name: "Last drawing" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Undo", exact: true })).toBeDisabled();

  const later = await context.newPage();
  await openApp(later);
  const offer = later.getByRole("complementary", { name: "Last drawing" });
  await expect(offer).toBeVisible();
  await expectAccessible(later, "the offer of a drawing");
  await offer.getByRole("button", { name: "Continue" }).click();
  await expect.poll(async () => (await colors(later))[RED]).toBe(256 + 30);
  await expect(offer).toHaveCount(0);
});

test("oil and fills stay whole when their layer is moved", async ({ page }) => {
  await openApp(page);
  await newCanvas(page, /^Large pixels/);
  const red = async () => {
    const found = await colors(page);
    return Object.entries(found).reduce((sum, [color, count]) => {
      const [, green] = color.split(",").map(Number);
      return green < 150 ? sum + count : sum;
    }, 0);
  };
  await page.keyboard.press("r");
  await draw(page, [0.1, 0.1], [0.6, 0.6]);
  await page.keyboard.press("g");
  await draw(page, [0.2, 0.3]);
  await expect.poll(red).toBeGreaterThan(3600);
  const whole = await red();
  // The place that was clicked leaves the picture, and most of the box stays.
  await page.keyboard.press("v");
  await draw(page, [0.8, 0.8], [0.55, 0.8]);
  await expect.poll(red).toBeLessThan(whole);
  await expect.poll(red).toBeGreaterThan(whole * 0.6);

  const tools = page.getByRole("toolbar", { name: "Paint and text" });
  await page.keyboard.press("b");
  await tools.getByRole("button", { name: "Brush settings" }).click();
  await page
    .getByRole("group", { name: "Brush shape" })
    .getByRole("button", { name: "Oil", exact: true })
    .click();
  await page.keyboard.press("Escape");
  await page.keyboard.press("v");
  await draw(page, [0.3, 0.8], [0.9, 0.8]);
  await expect.poll(red).toBeGreaterThan(whole * 0.6);
  const before = await red();
  await page.keyboard.press("b");
  await draw(page, [0.03, 0.9], [0.3, 0.9]);
  await expect.poll(red).toBeGreaterThan(before + 20);
});

test("a part of a layer can be selected, moved, scaled, turned, copied and deleted", async ({
  page,
}) => {
  await openApp(page);
  await newCanvas(page, /^Tiny pixels/);
  const red = async () => (await colors(page))[RED] ?? 0;
  const surface = page.locator("[data-draws]");
  const panel = page.getByRole("group", { name: "Selection", exact: true });
  await page.keyboard.press("p");
  // Three rows of the 32.
  for (const row of [8, 9, 10])
    await draw(page, [4.5 / 32, (row + 0.5) / 32], [11.5 / 32, (row + 0.5) / 32]);
  await expect.poll(red).toBe(24);

  await page.keyboard.press("a");
  await draw(page, [2.5 / 32, 6.5 / 32], [13.5 / 32, 12.5 / 32]);
  await expect(surface.locator("polygon")).toHaveCount(2);
  await expectAccessible(page, "a selection");
  await draw(page, [8 / 32, 9.5 / 32], [20 / 32, 21.5 / 32]);
  await expect(panel.getByRole("button", { name: "Done" })).toBeVisible();
  await expect.poll(red).toBe(24);

  // A quarter turn, from above the middle to its right.
  const handle = surface.locator("[data-turn=true]");
  const from = (await handle.boundingBox())!;
  const chosen = (await surface.locator("[data-turns=true]").boundingBox())!;
  const middle = { x: chosen.x + chosen.width / 2, y: chosen.y + chosen.height / 2 };
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(middle.x + 200, middle.y, { steps: 5 });
  await page.mouse.up();
  await expect.poll(red).toBeGreaterThan(15);

  await panel.getByRole("button", { name: "Duplicate" }).click();
  await page.keyboard.press("Delete");
  await expect.poll(red).toBeGreaterThan(15);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(red).toBeGreaterThan(24);

  await page.keyboard.press("Escape");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Delete");
  await expect.poll(red).toBe(0);
});

test("a corner scales a piece, and its layer takes it back in place", async ({ page }) => {
  await openApp(page);
  await newCanvas(page, /^Tiny pixels/);
  const red = async () => (await colors(page))[RED] ?? 0;
  const surface = page.locator("[data-draws]");
  await page.keyboard.press("p");
  await draw(page, [4.5 / 32, 14.5 / 32], [7.5 / 32, 14.5 / 32]);
  await page.keyboard.press("a");
  await draw(page, [4.2 / 32, 14.2 / 32], [7.8 / 32, 14.8 / 32]);
  await draw(page, [6 / 32, 14.5 / 32], [6 / 32, 20.5 / 32]);
  await expect(surface.locator("[data-handle]")).toHaveCount(9);
  const corner = (await surface.locator("[data-handle='2']").boundingBox())!;
  const box = (await surface.boundingBox())!;
  await page.mouse.move(corner.x + corner.width / 2, corner.y + corner.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + (box.width * 12) / 32, box.y + (box.height * 22) / 32, {
    steps: 5,
  });
  await page.mouse.up();
  // Twice as wide and high.
  await expect.poll(red).toBe(16);
  await page.keyboard.press("Enter");
  await expect(surface.locator("[data-handle]")).toHaveCount(0);
  await expect.poll(red).toBe(16);
  await page.keyboard.press("p");
  await draw(page, [20.5 / 32, 28.5 / 32]);
  await expect.poll(red).toBe(17);
});

test("a part of the picture itself comes off as a copy", async ({ page }) => {
  await openApp(page);
  await page.keyboard.press("a");
  await draw(page, [0.5, 0.5], [0.8, 0.8]);
  await draw(page, [0.6, 0.6], [0.4, 0.8]);
  const panel = page.getByRole("group", { name: "Selection", exact: true });
  await panel.getByRole("button", { name: "Flip" }).click();
  await panel.getByRole("button", { name: "Duplicate" }).click();
  await panel.getByRole("button", { name: "Done" }).click();
  await expect(page.locator("[data-handle]")).toHaveCount(0);
  await page
    .getByRole("navigation", { name: "Panels" })
    .getByRole("button", { name: "Layers", exact: true })
    .click();
  await expect(layers(page)).toHaveCount(2);
});

test("the pencil paints dither patterns that fit together", async ({ page }) => {
  await openApp(page);
  await newCanvas(page, /^Tiny pixels/);
  await page.keyboard.press("p");
  const tools = page.getByRole("toolbar", { name: "Paint and text" });
  await tools.getByRole("button", { name: "Brush settings" }).click();
  await page.getByRole("group", { name: "Pattern" }).getByRole("button", { name: "Bayer" }).click();
  await expectAccessible(page, "the dither patterns");
  await page.keyboard.press("Escape");
  // Two strokes beside and over each other: a checkerboard without a seam.
  await draw(page, [4.5 / 32, 20.5 / 32], [19.5 / 32, 20.5 / 32]);
  await draw(page, [10.5 / 32, 21.5 / 32], [25.5 / 32, 21.5 / 32]);
  await draw(page, [4.5 / 32, 20.5 / 32], [25.5 / 32, 20.5 / 32]);
  await expect.poll(async () => (await colors(page))[RED]).toBe(11 + 8);
});

test("two tabs with the same drawing keep both", async ({ page, context }) => {
  await openApp(page);
  await newCanvas(page, /^Tiny pixels/);
  await page.keyboard.press("p");
  await dot(page, 5, 20);
  await expect.poll(() => kept(page)).toEqual([["Canvas", 1]]);
  const other = await context.newPage();
  await openApp(other);
  await other.getByRole("button", { name: "Continue" }).click();
  await expect.poll(async () => (await colors(other))[RED]).toBe(1);
  for (const column of [7, 9, 11]) await dot(page, column, 20);
  await expect.poll(async () => (await kept(page)).at(-1)).toEqual(["Canvas", 4]);
  await other.keyboard.press("p");
  await dot(other, 20, 20);
  await expect
    .poll(() => kept(page))
    .toEqual([
      ["Canvas", 2],
      ["Canvas", 4],
    ]);
});

test("a stroke right before a reload comes back, and another file leaves the drawing as it was", async ({
  page,
}) => {
  await openApp(page);
  await newCanvas(page, /^Tiny pixels/);
  await page.keyboard.press("p");
  await dot(page, 5, 20);
  await expect.poll(() => kept(page)).toEqual([["Canvas", 1]]);
  await dot(page, 9, 20);
  await expect.poll(async () => (await colors(page))[RED]).toBe(2);
  await page.reload();
  await expect.poll(async () => (await colors(page))[RED]).toBe(2);

  await fileInput(page).setInputFiles("public/test-assets/image/pepper.png");
  await expect
    .poll(async () => (await kept(page)).map(([name]) => name).sort())
    .toEqual(["Canvas", "pepper.png"]);
});

test("says so when the browser has no room for the drawing", async ({ page }) => {
  await page.addInitScript(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      const request = put.apply(this, args);
      this.transaction.abort();
      return request;
    };
  });
  await openApp(page);
  await page.keyboard.press("p");
  await draw(page, [0.5, 0.6]);
  await expect(page.getByRole("status").getByText("has no room to keep the drawing")).toBeVisible();
});

test("brush settings fit on a small phone", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await openApp(page);
  await page.getByRole("button", { name: "Paint and text", exact: true }).click();
  await page.getByRole("button", { name: "Brush settings" }).click();
  const box = (await page.getByRole("dialog", { name: "Brush settings" }).boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(320);
});

test("a side stretches a piece, Alt scales it from the middle, and text has corners", async ({
  page,
}) => {
  await openApp(page);
  await newCanvas(page, /^Tiny pixels/);
  await page.keyboard.press("p");
  for (const row of [14, 15])
    await draw(page, [8.5 / 32, (row + 0.5) / 32], [9.5 / 32, (row + 0.5) / 32]);
  await page.keyboard.press("a");
  await draw(page, [8.2 / 32, 14.2 / 32], [9.8 / 32, 15.8 / 32]);
  await draw(page, [9 / 32, 15 / 32], [15 / 32, 19 / 32]);
  const surfaceBox = (await page.locator("[data-draws]").boundingBox())!;
  const pull = async (handle: number, columns: number, rows: number) => {
    const box = (await page.locator(`[data-handle="${handle}"]`).boundingBox())!;
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(
      x + (columns * surfaceBox.width) / 32,
      y + (rows * surfaceBox.height) / 32,
      { steps: 5 },
    );
    await page.mouse.up();
  };
  const red = async () => (await colors(page))[RED] ?? 0;
  await expect.poll(red).toBe(4);
  // The right side, two pixels out: four wide and two high.
  await pull(5, 2, 0);
  await expect.poll(red).toBe(8);
  // Both ways at once: four by four.
  await page.keyboard.down("Alt");
  await pull(6, 0, 1);
  await page.keyboard.up("Alt");
  await expect.poll(red).toBe(16);

  await page.keyboard.press("t");
  await draw(page, [0.2, 0.75]);
  await expect(page.locator("[data-handle]")).toHaveCount(4);
  const size = page
    .getByRole("group", { name: "Text settings" })
    .getByRole("slider", { name: "Text size" });
  const before = Number(await size.getAttribute("aria-valuenow"));
  await pull(2, 6, 6);
  await expect
    .poll(async () => Number(await size.getAttribute("aria-valuenow")))
    .toBeGreaterThan(before);
});

test("what is drawn shows while every filter is off", async ({ page }) => {
  await openApp(page);
  await expect(page.getByRole("list", { name: "Filters" }).getByRole("listitem")).toHaveCount(1);
  await page
    .getByRole("button", { name: /^Turn off / })
    .first()
    .click();
  await page.keyboard.press("p");
  const red = async () => (await colors(page))[RED] ?? 0;
  const before = await red();
  await draw(page, [0.4, 0.6], [0.6, 0.6]);
  await expect.poll(red).toBeGreaterThan(before + 20);
});

test("a layer above the filters keeps its colors, and mixes as it is told", async ({ page }) => {
  await openApp(page);
  await newCanvas(page, /^Tiny pixels/);
  await page.keyboard.press("p");
  await draw(page, [8.5 / 32, 8.5 / 32], [15.5 / 32, 8.5 / 32]);
  await addButton(page).click();
  await pickFilter(page, "Invert");
  const count = async (color: string) => (await colors(page))[color] ?? 0;
  await expect.poll(() => count(RED)).toBe(0);
  await page.getByRole("button", { name: "Layers", exact: true }).click();
  await page.getByRole("switch", { name: "Above the filters" }).click();
  await expect.poll(() => count(RED)).toBe(8);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => count(RED)).toBe(0);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect.poll(() => count(RED)).toBe(8);

  // The paper is black by now, and multiplying leaves it so.
  await choose(page, "Blend", "Multiply");
  await expect.poll(() => count(RED)).toBe(0);
  await choose(page, "Blend", "Screen");
  await expect.poll(() => count(RED)).toBe(8);
});

test("strokes repeat around the middle and across the edges", async ({ page }) => {
  await openApp(page);
  await newCanvas(page, /^Tiny pixels/);
  await page.keyboard.press("p");
  await page.getByRole("button", { name: "Brush settings" }).click();
  await page.getByRole("button", { name: "Symmetry" }).click();
  await setSlider(page.getByRole("slider", { name: "Around the middle" }), 4);
  await page.keyboard.press("Escape");
  const red = async () => (await colors(page))[RED] ?? 0;
  await draw(page, [10.5 / 32, 5.5 / 32]);
  await expect.poll(red).toBe(4);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(red).toBe(0);

  await page.getByRole("button", { name: "Brush settings" }).click();
  await page.getByRole("button", { name: "Symmetry" }).click();
  await setSlider(page.getByRole("slider", { name: "Around the middle" }), 1);
  await page.getByRole("switch", { name: "Seamless tile" }).click();
  await setSlider(page.getByRole("slider", { name: "Brush size" }), 3);
  await page.keyboard.press("Escape");
  // Three pixels wide on the corner: all nine show, in four places.
  await draw(page, [0.5 / 32, 0.5 / 32]);
  await expect.poll(red).toBe(9);
});

test("a brush is kept, smudges, and is there after a reload", async ({ page }) => {
  await openApp(page);
  await newCanvas(page, /^Small pixels/);
  await page.keyboard.press("b");
  await page.getByRole("button", { name: "Brush settings" }).click();
  const shapes = page.getByRole("group", { name: "Brush shape" });
  await setSlider(page.getByRole("slider", { name: "Brush size" }), 8, 0.2);
  await shapes.getByRole("button", { name: "Smudge" }).click();
  await page.getByRole("button", { name: "Save to my brushes" }).click();
  const mine = page.getByRole("group", { name: "My brushes" }).getByRole("button");
  await expect(mine).toHaveText(["Smudge 8"]);
  await shapes.getByRole("button", { name: "Round" }).click();
  await page.keyboard.press("Escape");
  await draw(page, [0.3, 0.2], [0.3, 0.8]);
  const before = await canvasPixels(result(page));

  await page.getByRole("button", { name: "Brush settings" }).click();
  await mine.click();
  await expectAccessible(page, "brush settings");
  await page.keyboard.press("Escape");
  await draw(page, [0.3, 0.5], [0.8, 0.5]);
  await expect.poll(() => canvasPixels(result(page))).not.toBe(before);

  await page.reload();
  await page.getByRole("button", { name: "Paint and text", exact: true }).click();
  await page.getByRole("button", { name: "Brush settings" }).click();
  await mine.click();
  await page.getByRole("button", { name: "Remove from my brushes" }).click();
  await expect(mine).toHaveCount(0);
});

test("cropping and extending keep the drawing in place, and undo brings the picture back", async ({
  page,
}) => {
  await openApp(page);
  await newCanvas(page, /^Tiny pixels/);
  await page.keyboard.press("p");
  await draw(page, [8.5 / 32, 8.5 / 32], [15.5 / 32, 8.5 / 32]);
  const seen = () =>
    result(page).evaluate((canvas: HTMLCanvasElement) => {
      const { data } = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
      const red: number[] = [];
      for (let i = 0; i < data.length; i += 4)
        if (data[i] === 255 && data[i + 1] === 59 && data[i + 3] === 255) red.push(i / 4);
      const first = red[0] ?? -1;
      return [
        canvas.width,
        canvas.height,
        red.length,
        first % canvas.width,
        Math.floor(first / canvas.width),
      ];
    });
  await expect.poll(seen).toEqual([32, 32, 8, 8, 8]);

  // Four of the eight are in what is selected.
  await page.keyboard.press("a");
  await draw(page, [4.2 / 32, 6.2 / 32], [11.8 / 32, 15.8 / 32]);
  await page
    .getByRole("group", { name: "Selection" })
    .getByRole("button", { name: "Crop" })
    .click();
  await expect.poll(seen).toEqual([8, 10, 4, 4, 2]);

  await runCommand(page, "Crop or resize");
  const dialog = page.getByRole("dialog", { name: "Crop or resize" });
  await expectAccessible(page, "crop or resize");
  await dialog.getByRole("textbox", { name: "Width" }).fill("32");
  await dialog.getByRole("textbox", { name: "Height" }).fill("32");
  await dialog.getByRole("button", { name: "top left" }).click();
  await dialog.getByRole("button", { name: "Resize", exact: true }).click();
  // What was cut off the picture is still in the drawing.
  await expect.poll(seen).toEqual([32, 32, 8, 4, 2]);

  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(seen).toEqual([8, 10, 4, 4, 2]);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(seen).toEqual([32, 32, 8, 8, 8]);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect.poll(seen).toEqual([8, 10, 4, 4, 2]);

  await runCommand(page, "Crop or resize");
  await dialog.getByRole("radio", { name: "Scale everything" }).check();
  await dialog.getByRole("textbox", { name: "Width" }).fill("16");
  await expect(dialog.getByRole("textbox", { name: "Height" })).toHaveValue("20");
  await dialog.getByRole("button", { name: "Scale", exact: true }).click();
  await expect.poll(seen).toEqual([16, 20, 16, 8, 4]);
});

test("a drawing is animated frame by frame, and exported as it loops", async ({ page }) => {
  await openApp(page);
  await newCanvas(page, /^Tiny pixels/);
  await page.keyboard.press("p");
  const red = async () => (await colors(page))[RED] ?? 0;
  await draw(page, [8.5 / 32, 8.5 / 32], [11.5 / 32, 8.5 / 32]);
  await expect.poll(red).toBe(4);

  await runCommand(page, "Animate frame by frame");
  const strip = page.getByRole("region", { name: "Frames" });
  const frames = strip.getByRole("group", { name: "All frames" }).getByRole("button");
  await expect(frames).toHaveCount(2);
  // The second is empty, with the first seen through it.
  await expect(strip.getByRole("button", { name: "Frame 2" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect.poll(red).toBe(0);
  await expect(page.locator("[data-onion]")).toBeVisible();
  await draw(page, [8.5 / 32, 20.5 / 32], [9.5 / 32, 20.5 / 32]);
  await expect.poll(red).toBe(2);
  await page.keyboard.press(",");
  await expect.poll(red).toBe(4);
  await expect(page.locator("[data-onion]")).toHaveCount(0);

  // What is undone takes the frame with it, and comes back whole.
  await strip.getByRole("button", { name: "Frame actions" }).click();
  await page.getByRole("menuitem", { name: "Duplicate" }).click();
  await expect(frames).toHaveCount(3);
  await draw(page, [20.5 / 32, 8.5 / 32]);
  await expect.poll(red).toBe(5);
  await page.keyboard.press(",");
  await expect.poll(red).toBe(4);
  await page.keyboard.press("ControlOrMeta+z");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(frames).toHaveCount(2);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(frames).toHaveCount(3);
  await strip.getByRole("button", { name: "Frame 2" }).click();
  await expect.poll(red).toBe(4);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect.poll(red).toBe(5);
  await expectAccessible(page, "frames");
  // It lies between the picture and the bottom line, as wide as the page.
  const lies = (await strip.boundingBox())!;
  const line = (await page.getByRole("contentinfo").boundingBox())!;
  expect(lies.x).toBe(0);
  expect(lies.width).toBe(line.width);
  expect(lies.y + lies.height).toBeLessThanOrEqual(line.y);

  await strip.getByRole("button", { name: "Play frames" }).click();
  await expect.poll(red).toBe(2);
  await expect.poll(red).toBe(4);
  // A press on the picture stops them.
  await page.locator("[data-stops]").click();
  await expect(strip.getByRole("button", { name: "Play frames" })).toBeVisible();
  // So do both menus, as what they offer is for one frame.
  await strip.getByRole("button", { name: "Play frames" }).click();
  await strip.getByRole("button", { name: "Frame 1" }).click({ button: "right" });
  await expect(page.getByRole("menu", { name: "Frame 1 actions" })).toBeVisible();
  await expect(strip.getByRole("button", { name: "Play frames" })).toBeVisible();
  await page.keyboard.press("Escape");
  await strip.getByRole("button", { name: "Play frames" }).click();
  await strip.getByRole("button", { name: "Frame actions" }).click();
  await expect(strip.getByRole("button", { name: "Play frames" })).toBeVisible();
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Export", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Export" });
  await dialog.getByRole("button", { name: "Render", exact: true }).click();
  const exported = dialog.getByRole("img", { name: "GIF export preview" });
  await expect(exported).toBeVisible();
  expect(
    await exported.evaluate(async (image: HTMLImageElement) => {
      const { body } = await fetch(image.src);
      const decoder = new ImageDecoder({ data: body!, type: "image/gif" });
      await decoder.completed;
      const found: number[] = [];
      for (
        let frameIndex = 0;
        frameIndex < decoder.tracks.selectedTrack!.frameCount;
        frameIndex++
      ) {
        const { image: frame } = await decoder.decode({ frameIndex });
        const canvas = new OffscreenCanvas(32, 32);
        const context = canvas.getContext("2d")!;
        context.imageSmoothingEnabled = false;
        context.drawImage(frame, 0, 0, 32, 32);
        const { data } = context.getImageData(0, 0, 32, 32);
        found.push(
          [...data].filter((value, at) => at % 4 === 1 && value < 128 && data[at - 1] > 128).length,
        );
      }
      return found;
    }),
  ).toEqual([4, 5, 2]);
  await page.keyboard.press("Escape");

  await page.reload();
  await expect(frames).toHaveCount(3);
});

test("what is selected on a large canvas comes back pixel for pixel", async ({ page }) => {
  await openApp(page);
  await newCanvas(page, /^Tiny pixels/);
  await page.keyboard.press("Shift+N");
  const dialog = page.getByRole("dialog", { name: "New canvas" });
  await dialog.getByRole("textbox", { name: "Width" }).fill("2600");
  await dialog.getByRole("textbox", { name: "Height" }).fill("1800");
  await dialog.getByRole("button", { name: "Create" }).click();
  await expect
    .poll(() => result(page).evaluate((canvas: HTMLCanvasElement) => canvas.width))
    .toBe(2600);
  await page.keyboard.press("p");
  await draw(page, [0.1, 0.1], [0.9, 0.85]);
  await draw(page, [0.1, 0.8], [0.9, 0.3]);
  await expect.poll(async () => (await colors(page))[RED] ?? 0).toBeGreaterThan(100);
  const before = await settledPixels(page);

  const panel = page.getByRole("group", { name: "Selection", exact: true });
  const thereAndBack = async () => {
    await draw(page, [0.5, 0.5], [0.6, 0.5]);
    await expect.poll(() => canvasPixels(result(page))).not.toBe(before);
    await draw(page, [0.6, 0.5], [0.5, 0.5]);
    await panel.getByRole("button", { name: "Done" }).click();
    await expect.poll(() => canvasPixels(result(page))).toBe(before);
  };
  await page.keyboard.press("ControlOrMeta+a");
  await thereAndBack();
  await panel.getByRole("button", { name: "Lasso" }).click();
  await draw(page, [0.3, 0.3], [0.7, 0.25], [0.8, 0.7], [0.4, 0.75], [0.3, 0.3]);
  await thereAndBack();
});

test("a small piece moves by its middle, and keeps its size with undo", async ({ page }) => {
  await openApp(page);
  await newCanvas(page, /^Square/);
  await page.keyboard.press("b");
  await draw(page, [0.2, 0.2], [0.8, 0.8]);
  await expect.poll(async () => (await colors(page))[RED] ?? 0).toBeGreaterThan(1000);
  await page.keyboard.press("a");
  await draw(page, [0.5, 0.5], [0.52, 0.52]);
  await draw(page, [0.51, 0.51], [0.6, 0.3]);
  const piece = page.locator("[data-turns=true]");
  const size = async () => {
    const { width, height } = (await piece.boundingBox())!;
    return [Math.round(width), Math.round(height)];
  };
  await expect(piece).toBeVisible();
  const before = await size();
  const place = (await piece.boundingBox())!;
  await draw(page, [0.6, 0.3], [0.3, 0.6]);
  await expect.poll(async () => (await piece.boundingBox())!.x).toBeLessThan(place.x - 50);
  expect(await size()).toEqual(before);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await piece.boundingBox())!.x).toBeCloseTo(place.x, 0);
  expect(await size()).toEqual(before);
});

test("Select takes the drawing also after a reload, and Copy image the result once the tools are closed", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openApp(page);
  await newCanvas(page, /^Tiny pixels/);
  const red = async () => (await colors(page))[RED] ?? 0;
  await page.keyboard.press("p");
  await draw(page, [4.5 / 32, 8.5 / 32], [9.5 / 32, 8.5 / 32]);
  await expect.poll(red).toBe(6);
  await expect.poll(() => kept(page)).toEqual([["Canvas", 1]]);
  await page.reload();
  await expect.poll(red).toBe(6);
  await page.keyboard.press("b");
  await page.keyboard.press("a");
  await draw(page, [4.2 / 32, 8.2 / 32], [6.8 / 32, 8.8 / 32]);
  await page.keyboard.press("Delete");
  await expect.poll(red).toBe(3);

  await draw(page, [7.2 / 32, 8.2 / 32], [9.8 / 32, 8.8 / 32]);
  await draw(page, [8.5 / 32, 8.5 / 32], [8.5 / 32, 20.5 / 32]);
  await expect(page.locator("[data-handle]").first()).toBeVisible();
  // By a corner, to twice the size and a bit.
  const corner = (await page.locator("[data-handle='2']").boundingBox())!;
  const box = (await surface(page).boundingBox())!;
  await page.mouse.move(corner.x + corner.width / 2, corner.y + corner.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + (box.width * 14.3) / 32, box.y + (box.height * 22.4) / 32);
  await page.mouse.up();
  await expect
    .poll(async () => Object.keys(await colors(page)).sort())
    .toEqual([RED, WHITE].sort());

  // Once to put the piece down, and once to close the tools.
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(surface(page)).toHaveCount(0);
  await runCommand(page, "Copy image");
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const [item] = await navigator.clipboard.read();
        // Until it is there, what was copied before is.
        if (!item?.types.includes("image/png")) return 0;
        return (await createImageBitmap(await item.getType("image/png"))).width;
      }),
    )
    .toBe(32);
});

test("a recording plays the frames of a drawing, and a contact sheet keeps their number", async ({
  page,
}) => {
  await openApp(page);
  await runCommand(page, "Animate frame by frame");
  await draw(page, [0.3, 0.3], [0.6, 0.6]);
  await page.keyboard.press("ControlOrMeta+s");
  const dialog = page.getByRole("dialog", { name: "Export", exact: true });
  await dialog.getByRole("radio", { name: "Contact sheet" }).check();
  await dialog.getByRole("radio", { name: "GIF" }).check();
  await dialog.getByRole("button", { name: "Render", exact: true }).click();
  await expect(dialog.getByText(/2 frames/).first()).toBeVisible();

  await dialog.getByRole("radio", { name: "Video", exact: true }).check();
  await dialog.getByRole("button", { name: "Record" }).click();
  // By its label alone, as the window hides the rest of the page from roles.
  const shown = () => canvasPixels(page.locator('canvas[aria-label="Result"]'));
  const first = await shown();
  await expect.poll(shown).not.toBe(first);
  await expect(dialog.getByText(/0:(0[1-9]|[1-5]\d)/).first()).toBeVisible();
  await dialog.getByRole("button", { name: "Stop" }).click();
  const film = dialog.locator("video");
  await expect(film).toBeVisible();
  await expect
    .poll(() => film.evaluate((node: HTMLVideoElement) => node.videoWidth))
    .toBeGreaterThan(0);
});
