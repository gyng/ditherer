import { expect, type Locator, type Page } from "@playwright/test";
import {
  addButton,
  canvasPixels,
  expectDrawn,
  expectSteps,
  filterSearch,
  openApp,
  openReplace,
  original,
  pickFilter,
  result,
  runCommand,
  sharedMedia,
  source,
  stepAction,
  stepOff,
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

async function replaceWithInvert(page: Page) {
  await openReplace(page, "Floyd-Steinberg");
  await pickFilter(page, "Invert");
}

async function expectInverted(page: Page) {
  const patch = (picture: Locator) =>
    picture.evaluate((canvas: HTMLCanvasElement) =>
      Array.from(canvas.getContext("2d")!.getImageData(0, 0, 4, 4).data),
    );
  const pixels = await patch(original(page));
  await expect
    .poll(() => patch(result(page)))
    .toEqual(pixels.map((value, i) => (i % 4 === 3 ? value : 255 - value)));
}

test("a filter worker script that cannot load still leaves a working editor", async ({ page }) => {
  let blocked = 0;
  await page.context().route(/\/filterWorker(?:-[^/?]+\.js|\.ts)(?:\?|$)/, (route) => {
    blocked++;
    return route.abort();
  });
  await openApp(page);
  expect(blocked).toBeGreaterThanOrEqual(2);
  await replaceWithInvert(page);
  await expectInverted(page);
});

async function failInvert(page: Page, fault: "crash" | "hang") {
  await page.addInitScript((fault) => {
    const post = Worker.prototype.postMessage;
    const workers = new WeakSet<Worker>();
    const stats = { workers: 0, attempts: 0 };
    Object.assign(window, { invertStats: stats });
    Worker.prototype.postMessage = function (message, transfer) {
      // Only the still editor asks for intermediate pictures. Leave previews alone.
      if (message.progress && message.stepOutputs && message.chain[0]?.displayName === "Invert") {
        if (!workers.has(this)) {
          workers.add(this);
          stats.workers++;
        }
        stats.attempts++;
        if (fault === "hang" || stats.attempts === 1) {
          // Announce the step, then never answer. Shorten only the watchdog
          // armed during this notification, including on the second attempt.
          const timeout = window.setTimeout;
          try {
            window.setTimeout = ((fn: TimerHandler) =>
              timeout(fn, 100)) as typeof window.setTimeout;
            this.dispatchEvent(new MessageEvent("message", { data: { id: message.id, step: 0 } }));
          } finally {
            window.setTimeout = timeout;
          }
          if (fault === "crash")
            this.dispatchEvent(
              new ErrorEvent("error", { cancelable: true, message: "Filter crash" }),
            );
          return;
        }
      }
      return Reflect.apply(post, this, [message, transfer]);
    };
  }, fault);
  return () =>
    page.evaluate(
      () =>
        (window as unknown as { invertStats: { workers: number; attempts: number } }).invertStats,
    );
}

test("one filter worker crash recovers in a fresh worker without another edit", async ({
  page,
}) => {
  const stats = await failInvert(page, "crash");
  await openApp(page);
  await replaceWithInvert(page);
  await expectInverted(page);
  expect(await stats()).toEqual({ workers: 2, attempts: 2 });
});

test("a repeatedly hung step keeps the last picture until the step is turned off", async ({
  page,
}) => {
  const stats = await failInvert(page, "hang");
  await openApp(page);
  const before = await canvasPixels(result(page));
  const plain = await canvasPixels(original(page));
  expect(before).not.toBe(plain);
  await replaceWithInvert(page);
  const alert = page.getByRole("alert");
  await expect(alert).toHaveText(/Invert stopped responding.*turn off/i);
  await expect(alert).toBeVisible();
  expect(await canvasPixels(result(page))).toBe(before);
  await stepAction(page, "Invert", "Turn off");
  await expect(stepOff(page, "Invert")).toBeVisible();
  await expect(alert).toHaveCount(0);
  await expect.poll(() => canvasPixels(result(page))).toBe(plain);
  expect(await stats()).toEqual({ workers: 2, attempts: 2 });
});

for (const mode of ["blocked", "full"] as const) {
  test(`the editor works with ${mode} preference storage and reports a failed palette save`, async ({
    page,
  }) => {
    await page.addInitScript((mode) => {
      if (mode === "blocked") {
        Object.defineProperty(window, "localStorage", {
          get() {
            throw new DOMException("Storage disabled", "SecurityError");
          },
        });
      } else {
        Storage.prototype.setItem = () => {
          throw new DOMException("Full", "QuotaExceededError");
        };
      }
    }, mode);
    await openApp(page);
    await runCommand(page, "WebGL acceleration");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: /^Color 1,/ }).press("Delete");
    await page.getByRole("button", { name: "Palette actions" }).click();
    await page.getByRole("menuitem", { name: "Save", exact: true }).click();
    const saver = page.getByRole("dialog", { name: "Save palette" });
    await saver.getByRole("textbox").fill("Custom ink");
    await saver.getByRole("button", { name: "Save", exact: true }).click();
    await expect(saver.getByRole("alert")).toContainText(/could not save/i);
    await page.keyboard.press("Escape");
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Palette actions" }).click();
    await page.getByRole("menuitem", { name: "Export", exact: true }).click();
    expect((await download).suggestedFilename()).toBe("palette.json");
  });
}
