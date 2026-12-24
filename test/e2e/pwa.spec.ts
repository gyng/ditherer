import { expect } from "@playwright/test";
import { openApp, result, source, test, isDrawn } from "./app";

test.use({ serviceWorkers: "allow" });

test("the app opens and works without a network once it was visited", async ({ page, context }) => {
  await openApp(page);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await context.setOffline(true);
  await page.goto("/");
  await expect(source(page)).toHaveText("akiyo.mp4");
  await expect.poll(() => isDrawn(result(page))).toBe(true);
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
