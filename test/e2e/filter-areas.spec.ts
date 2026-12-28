import { expect, type Page } from "@playwright/test";
import {
  canvasPixels,
  expectAccessible,
  expectSteps,
  openApp,
  PHONE,
  result,
  runCommand,
  step,
  test,
} from "./app";

const panels = (page: Page) => page.getByRole("navigation", { name: "Panels" });
const layers = (page: Page) => page.getByRole("list", { name: "Layers, from the top" });

/** Paints an area across the lower half of the picture. */
const paintArea = async (page: Page) => {
  await page.getByRole("button", { name: "Paint and text", exact: true }).click();
  const tools = page.getByRole("toolbar", { name: "Paint and text" });
  await tools.getByRole("button", { name: "Filter brush", exact: true }).click();
  const box = (await page.locator("[data-draws]").boundingBox())!;
  const at = (x: number, y: number) => [box.x + box.width * x, box.y + box.height * y] as const;
  await page.mouse.move(...at(0.2, 0.75));
  await page.mouse.down();
  await page.mouse.move(...at(0.8, 0.75), { steps: 5 });
  await page.mouse.up();
};

/** Which rows of the result differ from what was kept, as shares of its height. */
const keepResult = (page: Page) =>
  result(page).evaluate((canvas: HTMLCanvasElement) => {
    const { width, height } = canvas;
    (window as never as { kept: ImageData }).kept = canvas
      .getContext("2d")!
      .getImageData(0, 0, width, height);
  });
const changedRows = (page: Page) =>
  result(page).evaluate((canvas: HTMLCanvasElement) => {
    const { width, height } = canvas;
    const before = (window as never as { kept: ImageData }).kept.data;
    const now = canvas.getContext("2d")!.getImageData(0, 0, width, height).data;
    const rows = Array.from({ length: height }, (_, y) => y).filter((y) =>
      now
        .subarray(y * width * 4, (y + 1) * width * 4)
        .some((v, i) => v !== before[y * width * 4 + i]),
    );
    return rows.length ? [rows[0] / height, rows[rows.length - 1] / height] : null;
  });

test("an area has filters of its own, and the rest of the picture stays", async ({ page }) => {
  await openApp(page);
  await keepResult(page);
  await paintArea(page);
  await expectSteps(page, ["Pixelate"]);
  await expect.poll(() => changedRows(page)).not.toBeNull();
  const [top, bottom] = (await changedRows(page))!;
  expect(top).toBeGreaterThan(0.6);
  expect(bottom).toBeLessThan(0.9);

  // A look goes to the area alone.
  const pixelated = await canvasPixels(result(page));
  await runCommand(page, "Random look");
  await expect.poll(() => canvasPixels(result(page))).not.toBe(pixelated);
  expect((await changedRows(page))![0]).toBeGreaterThan(0.6);

  // The filters of the picture are still there, and leave the area alone.
  await panels(page).getByRole("button", { name: "Layers", exact: true }).click();
  await page.getByRole("button", { name: "Picture", exact: true }).click();
  await page.getByRole("button", { name: "Filters of the picture" }).press("Enter");
  await expect(panels(page).getByRole("button", { name: "Filters", exact: true })).toBeFocused();
  await expect(step(page, "Floyd-Steinberg")).toBeVisible();

  await panels(page).getByRole("button", { name: "Layers", exact: true }).click();
  await layers(page).getByRole("button", { name: "Hide Area 1" }).click();
  await expect.poll(() => changedRows(page)).toBeNull();
  await layers(page).getByRole("button", { name: "Show Area 1" }).click();
  await expect.poll(() => changedRows(page)).not.toBeNull();
  await layers(page).getByRole("button", { name: "Remove Area 1" }).click();
  await expect.poll(() => changedRows(page)).toBeNull();
  await expect(layers(page).getByRole("listitem")).toHaveCount(0);

  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(layers(page).getByRole("listitem")).toHaveCount(1);
  await expect.poll(() => changedRows(page)).not.toBeNull();
});

test("the menu of panels opens one at a time and closes it again", async ({ page }) => {
  await openApp(page);
  const button = (name: string) => panels(page).getByRole("button", { name, exact: true });
  const filters = page.getByRole("complementary", { name: "Filters" });
  const mixer = page.getByRole("dialog", { name: "Mixer", exact: true });
  await expect(filters).toBeVisible();
  await expect(button("Filters")).toHaveAttribute("aria-expanded", "true");

  await button("Mixer").click();
  await expect(mixer).toBeVisible();
  await button("Layers").click();
  await expect(mixer).toHaveCount(0);
  await expect(page.getByRole("complementary", { name: "Layers" })).toBeVisible();
  await expect(filters).toHaveCount(0);
  await expectAccessible(page, "Layers");

  const narrow = (await page.getByRole("main").boundingBox())!.width;
  await button("Layers").click();
  await expect(page.getByRole("complementary")).toHaveCount(0);
  const main = page.getByRole("main");
  expect((await main.boundingBox())!.width).toBeGreaterThan(narrow);
  // The mixer lies beside the picture, not on it.
  await button("Mixer").click();
  await expect(mixer).toBeVisible();
  await expect.poll(async () => (await main.boundingBox())!.width).toBe(narrow);
});

test("an area can be painted on a phone", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await openApp(page);
  await paintArea(page);
  await expectSteps(page, ["Pixelate"]);
  await panels(page).getByRole("button", { name: "Layers", exact: true }).click();
  await expect(layers(page).getByRole("listitem")).toHaveCount(1);
  await expectAccessible(page, "Layers on a phone");
});
