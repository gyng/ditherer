import { expect, type Page } from "@playwright/test";
import { canvasPixels, expectAccessible, openApp, original, result, test } from "./app";

const surface = (page: Page) => page.locator("[data-draws]");
const layers = (page: Page) =>
  page.getByRole("list", { name: "Layers, from the top" }).getByRole("listitem");

const newCanvas = async (page: Page, size: RegExp) => {
  await page.keyboard.press("Shift+N");
  const dialog = page.getByRole("dialog", { name: "New canvas" });
  await dialog.getByRole("button", { name: size }).click();
  await dialog.getByRole("button", { name: "Create" }).click();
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
  const all = before;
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
  await expect(dialog.getByRole("status")).toContainText("was for Brush");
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
  const saved = () =>
    page.evaluate(
      () =>
        new Promise<number>((resolve) => {
          const request = indexedDB.open("ditherer");
          request.onsuccess = () => {
            const all = request.result.transaction("drawings").objectStore("drawings").getAll();
            all.onsuccess = () => {
              request.result.close();
              const project = all.result[0]?.project ?? "";
              resolve(project.split('"kind": "pencil"').length - 1);
            };
          };
        }),
    );
  await expect.poll(saved).toBe(1);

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
