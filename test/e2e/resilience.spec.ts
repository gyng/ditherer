import { expect } from "@playwright/test";
import {
  addButton,
  canvasPixels,
  expectDrawn,
  expectSteps,
  filterSearch,
  openApp,
  original,
  result,
  runCommand,
  sharedMedia,
  source,
  test,
} from "./app";

test("a file that fails to load is reported, and another can be opened", async ({ page }) => {
  await page.route("**/test-assets/image/pepper.png", (route) =>
    route.fulfill({ status: 404, body: "missing" }),
  );
  await page.goto("/?testMedia=image%3Apepper.png");
  const error = page.getByRole("alert");
  await expect(error).toHaveText("Could not open that file");
  await expect(error).toHaveAttribute("data-tip", /Failed to load image asset/);
  await expect(
    page.getByRole("button", { name: "Open, drop or paste an image or video" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Export", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Dismiss" }).click();
  await expect(error).toHaveCount(0);

  await runCommand(page, "Example image", "lenna.png");
  await expect(source(page)).toHaveText("lenna.png");
  await expectDrawn(result(page));
});

test("a failed replacement keeps the open file and its pixels", async ({ page }) => {
  // Before opening, since the app preloads one of its examples at random.
  await page.route("**/test-assets/image/lenna.png", (route) =>
    route.fulfill({ status: 404, body: "missing" }),
  );
  await openApp(page);
  const pixels = await canvasPixels(original(page));
  await runCommand(page, "Example image", "lenna.png");
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(source(page)).toHaveText("pepper.png");
  expect(await canvasPixels(original(page))).toBe(pixels);
  expect(sharedMedia(page)).toBe("image:pepper.png");
});

test("filters that need WebGL say so on devices without it, and cannot be added", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (contextId: string, ...args: unknown[]) {
      if (contextId === "webgl2") return null;
      return getContext.call(
        this,
        contextId as "2d",
        ...(args as [CanvasRenderingContext2DSettings]),
      );
    } as typeof HTMLCanvasElement.prototype.getContext;
  });
  await openApp(page);

  await runCommand(page, "Browse looks");
  const looks = page.getByRole("dialog", { name: "Looks", exact: true });
  await looks.getByRole("button", { name: "Filters", exact: true }).click();
  await looks.getByRole("searchbox").fill("Black Hole Lens");
  const cell = looks.getByRole("option", { name: "Black Hole Lens", exact: true });
  await expect(cell).toHaveAttribute("aria-disabled", "true");
  await expect(looks.getByRole("region", { name: "Details" })).toContainText("Needs WebGL2");
  await expect(looks.getByRole("button", { name: "Add to chain" })).toBeDisabled();
  await looks.getByRole("button", { name: "Close" }).click();

  await addButton(page).click();
  await filterSearch(page).fill("Black Hole Lens");
  const option = page.getByRole("option", { name: /^Black Hole Lens/ });
  await expect(option).toContainText("Needs WebGL2");
  await expect(option).toHaveAttribute("aria-disabled", "true");
  await page.keyboard.press("Escape");
  await expectSteps(page, ["Floyd-Steinberg"]);
});
