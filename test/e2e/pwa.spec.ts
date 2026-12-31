import { expect } from "@playwright/test";
import { canvasPixels, openApp, playback, result, runCommand, source, test, isDrawn } from "./app";

test.use({ serviceWorkers: "allow" });
test.skip(
  process.env.COLLECT_BROWSER_COVERAGE === "1" || process.env.PLAYWRIGHT_DEV === "1",
  "Only a build has the service worker",
);

for (const { kind, file, fromMenu } of [
  { kind: "image", file: "airplane.png" },
  { kind: "video", file: "city_4cif.mp4" },
  { kind: "image", file: "lenna.png", fromMenu: true },
]) {
  const opened = fromMenu
    ? "an image picked during installation"
    : `a shared ${kind} loaded before installation`;
  test(`${opened} reopens offline`, async ({ page, context }) => {
    // The first picture arrives before the worker takes control. Give the
    // player the first MiB and the MP4 metadata at the end. Leave the middle
    // buffering so a later seek must read from the newly installed worker.
    if (kind === "video") {
      await page.route(`**/test-assets/video/${file}`, async (route) => {
        const range = route.request().headers().range;
        const start = Number(range?.match(/^bytes=(\d+)-/)?.[1]);
        if (!range || start >= 6_000_000) return route.continue();
        if (start === 0) {
          const response = await route.fetch({ headers: { range: "bytes=0-1048575" } });
          await route.fulfill({ response });
        }
      });
    }
    await page.addInitScript(() => {
      const workers = navigator.serviceWorker;
      const register = workers.register.bind(workers);
      const ready = new Promise<void>((resolve) =>
        window.addEventListener("install-now", () => resolve(), { once: true }),
      );
      workers.register = (...args) => ready.then(() => register(...args));
    });
    const install = async () => {
      await page.evaluate(() => window.dispatchEvent(new Event("install-now")));
      await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    };
    if (fromMenu) {
      await openApp(page);
      // The address still names the previous file while the new one loads.
      await page.route(
        `**/test-assets/image/${file}`,
        async (route) => {
          await install();
          await route.continue();
        },
        { times: 1 },
      );
      await runCommand(page, "Example image", file);
      await expect(source(page)).toHaveText(file);
    } else {
      await openApp(page, `${kind}:${file}`);
      await install();
    }
    await expect
      .poll(() =>
        page.evaluate(
          async (path) => (await caches.match(path))?.status,
          `test-assets/${kind}/${file}`,
        ),
      )
      .toBe(200);
    await context.setOffline(true);
    const position = playback(page).getByRole("slider", { name: "Position" });
    const time = async () => Number(await position.getAttribute("aria-valuenow"));
    if (kind === "video") {
      // A player can report the seek target even if decoding then stops.
      // Verify time moves past the midpoint and the filters draw a new frame.
      const first = await canvasPixels(result(page));
      const bar = (await playback(page).locator('[data-part="slider"]').boundingBox())!;
      await page.mouse.click(bar.x + bar.width / 2, bar.y + bar.height / 2);
      await expect.poll(time).toBeGreaterThan(5.3);
      await expect.poll(async () => (await canvasPixels(result(page))) !== first).toBe(true);
    }
    await page.reload();
    await expect(source(page)).toHaveText(file);
    await expect.poll(() => isDrawn(result(page))).toBe(true);
    if (kind === "video") await expect.poll(time).toBeGreaterThan(0.2);
  });
}

test("the app opens and works without a network once it was visited", async ({ page, context }) => {
  await openApp(page);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await context.setOffline(true);
  const missing: string[] = [];
  page.on("requestfailed", (request) => {
    // A player can cancel a range request when it already has enough data.
    if (request.failure()?.errorText !== "net::ERR_ABORTED") missing.push(request.url());
  });
  await page.goto("/");
  await expect(source(page)).toHaveText("akiyo.mp4");
  await expect.poll(() => isDrawn(result(page))).toBe(true);
  // With the pictures of the looks.
  await page.keyboard.press("Shift+L");
  const looks = page.getByRole("dialog", { name: "Looks" });
  await expect(looks).toBeVisible();
  const asked = () =>
    page.evaluate(() =>
      performance.getEntriesByType("resource").some(({ name }) => name.includes("looks/atlas")),
    );
  await expect.poll(asked).toBe(true);
  expect(missing).toEqual([]);
  await page.keyboard.press("Escape");
  // The clip goes on from another place, which players ask for as a part of the file.
  await page.getByRole("slider", { name: /seek|position/i }).press("End");
  await context.setOffline(false);
});

test("what another app shares opens", async ({ page }) => {
  await openApp(page);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await expect(source(page)).toBeVisible();
  // As the system does it for an installed app.
  await page.evaluate(async () => {
    const picture = await (await fetch("test-assets/image/pepper.png")).blob();
    const form = document.createElement("form");
    Object.assign(form, { method: "post", action: "share", enctype: "multipart/form-data" });
    const input = Object.assign(document.createElement("input"), { type: "file", name: "file" });
    const files = new DataTransfer();
    files.items.add(new File([picture], "from a friend.png", { type: "image/png" }));
    input.files = files.files;
    form.append(input);
    document.body.append(form);
    form.submit();
  });
  await expect(source(page)).toHaveText("from a friend.png");
  await page.reload();
  await expect(source(page)).not.toHaveText("from a friend.png");
});

test.describe("in another language", () => {
  test.use({ locale: "ja-JP" });
  test("a language chosen on the first visit is kept for use without a network", async ({
    page,
    context,
  }) => {
    await page.goto("/");
    await page.waitForFunction(() => navigator.serviceWorker.controller);
    await page.getByRole("button", { name: "日本語で表示しますか？" }).click();
    await expect(page.locator("html")).toHaveAttribute("lang", "ja");
    const kept = () =>
      page.evaluate(async () => {
        const files = await (await caches.open("ditherer-media")).keys();
        return files.filter(({ url }) => url.includes("/locales/ja")).length;
      });
    await expect.poll(kept).toBe(2);
    await context.setOffline(true);
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("lang", "ja");
    await context.setOffline(false);
  });
});
