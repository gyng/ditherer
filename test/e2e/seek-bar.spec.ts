import { expect } from "@playwright/test";
import { openApp, playback as playbackOf, runCommand, test } from "./app";

test("the video waits while the seek bar is held, and plays on from there", async ({ page }) => {
  await openApp(page, "video:akiyo.mp4");
  const playback = page.getByRole("region", { name: "Playback" });
  const position = playback.getByRole("slider", { name: "Position" });
  const at = async () => Number(await position.getAttribute("aria-valuenow"));
  await expect.poll(at).toBeGreaterThan(0.2);

  const bar = (await playback.locator('[data-part="slider"]').boundingBox())!;
  const y = bar.y + bar.height / 2;
  await page.mouse.move(bar.x + bar.width * 0.3, y);
  await page.mouse.down();
  await page.mouse.move(bar.x + bar.width * 0.6, y, { steps: 6 });
  await expect.poll(at).toBeGreaterThan(4);

  // Playing would show over this many frames.
  const held = await at();
  const moved = await position.evaluate(
    (thumb) =>
      new Promise<number>((resolve) => {
        const from = Number(thumb.getAttribute("aria-valuenow"));
        let frames = 0;
        const next = () => {
          if (++frames < 45) requestAnimationFrame(next);
          else resolve(Math.abs(Number(thumb.getAttribute("aria-valuenow")) - from));
        };
        requestAnimationFrame(next);
      }),
  );
  expect(moved).toBeLessThan(0.1);
  // Nothing in the controls moved out from under the pointer.
  await expect(playback.getByRole("button", { name: "Pause", exact: true })).toBeVisible();

  await page.mouse.up();
  await expect.poll(at).toBeGreaterThan(held + 0.3);
});

test("the seek bar never steps back while it plays, and a loop starts at the start", async ({
  page,
}) => {
  await openApp(page, "video:akiyo.mp4");
  const playback = page.getByRole("region", { name: "Playback" });
  const position = playback.getByRole("slider", { name: "Position" });
  const at = async () => Number(await position.getAttribute("aria-valuenow"));
  await expect.poll(at).toBeGreaterThan(0.2);
  // Close to the end of ten seconds.
  await position.press("End");
  for (let i = 0; i < 20; i += 1) await position.press("PageDown");
  const places = await position.evaluate(
    (thumb) =>
      new Promise<number[]>((resolve) => {
        const track = thumb.closest('[data-part="slider"]')!.getBoundingClientRect();
        const seen: number[] = [];
        const next = () => {
          const { left, width } = thumb.getBoundingClientRect();
          seen.push((left - track.left) / (track.width - width));
          const looped = seen.findIndex((place, i) => i > 0 && place < seen[i - 1] - 0.5);
          if (looped < 0 || seen.length < looped + 30) requestAnimationFrame(next);
          else resolve(seen);
        };
        next();
      }),
  );
  const steps = places.slice(1).map((place, i) => place - places[i]);
  const loop = steps.findIndex((step) => step < -0.5);
  expect(places[loop + 1]).toBeLessThan(0.03);
  // The keys pressed above still ease into place at first.
  expect(Math.min(...steps.slice(20, loop), ...steps.slice(loop + 1))).toBeGreaterThan(-0.001);
});

test("a right click never drags the seek bar, and marks the part to export", async ({ page }) => {
  await openApp(page, "video:akiyo.mp4");
  await playbackOf(page).getByRole("button", { name: "Pause", exact: true }).click();
  const seek = playbackOf(page).getByRole("slider", { name: "Position" });
  const bar = (await playbackOf(page).locator('[data-part="slider"]').boundingBox())!;
  const at = (part: number) => [bar.x + bar.width * part, bar.y + bar.height / 2] as const;
  // Pause dispatches the last decoded frame, possibly after the click returns.
  await expect(playbackOf(page).getByRole("button", { name: "Play", exact: true })).toBeVisible();
  const before = await seek.evaluate(async (thumb) => {
    let value = thumb.getAttribute("aria-valuenow");
    for (let stable = 0; stable < 3;) {
      await new Promise(requestAnimationFrame);
      const next = thumb.getAttribute("aria-valuenow");
      stable = next === value ? stable + 1 : 0;
      value = next;
    }
    return value!;
  });

  // The menu takes the release, so the page never hears of it.
  await page.mouse.move(...at(0.8));
  await page.mouse.down({ button: "right" });
  await page.mouse.move(...at(0.9), { steps: 4 });
  await page.mouse.up({ button: "right" });
  await page.keyboard.press("Escape");
  await expect(seek).toHaveAttribute("aria-valuenow", before);

  await page.mouse.click(...at(0.2), { button: "right" });
  await page.getByRole("menuitem", { name: "Set start here" }).click();
  await page.mouse.click(...at(0.5), { button: "right" });
  await page.getByRole("menuitem", { name: "Set end here" }).click();
  await expect(seek).toHaveAttribute("aria-valuenow", before);

  // A mark can be dragged, and cleared without the other.
  const start = playbackOf(page).getByRole("slider", { name: "Start mark" });
  const mark = (await start.boundingBox())!;
  await page.mouse.move(mark.x + mark.width - 2, mark.y + mark.height / 2);
  await page.mouse.down();
  await page.mouse.move(...at(0.4), { steps: 6 });
  await page.mouse.up();
  await expect
    .poll(async () => Number(await start.getAttribute("aria-valuenow")))
    .toBeGreaterThan(3.5);
  await start.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Clear start mark" }).click();
  await expect(start).toHaveAttribute("aria-valuenow", "0");
  await page.mouse.click(...at(0.2), { button: "right" });
  await page.getByRole("menuitem", { name: "Set start here" }).click();

  await runCommand(page, "Export image or video");
  const dialog = page.getByRole("dialog", { name: "Export" });
  // A tenth of a second either way, as a click lands on a whole pixel.
  await expect(dialog.getByText(/, (1\.9|2\.0)\d s to (4\.9|5\.0)\d s/)).toBeVisible();
  await dialog
    .locator('[data-part="slider"]')
    .first()
    .click({ button: "right", position: { x: 20, y: 10 } });
  await page.getByRole("menuitem", { name: "Clear marks" }).click();
  await expect(dialog.getByText(/whole video/)).toBeVisible();
});

test("the mark keys leave lists alone", async ({ page }) => {
  await openApp(page, "video:akiyo.mp4");
  await page.getByRole("button", { name: "Share", exact: true }).click();
  await page.getByRole("menu", { name: "Share" }).press("i");
  await page.keyboard.press("Escape");
  const start = playbackOf(page).getByRole("slider", { name: "Start mark" });
  await expect(start).toHaveCount(0);
  await page.keyboard.press("i");
  await expect(start).toHaveCount(1);
});

test("a video repeats the marked part", async ({ page }) => {
  test.slow();
  await openApp(page, "video:akiyo.mp4");
  const seek = playbackOf(page).getByRole("slider", { name: "Position" });
  const bar = (await playbackOf(page).locator('[data-part="slider"]').boundingBox())!;
  const at = (part: number) => [bar.x + bar.width * part, bar.y + bar.height / 2] as const;
  await page.mouse.click(...at(0.5), { button: "right" });
  await page.getByRole("menuitem", { name: "Set start here" }).click();
  await page.mouse.click(...at(0.6), { button: "right" });
  await page.getByRole("menuitem", { name: "Set end here" }).click();
  await page.mouse.click(...at(0.55));

  // Until it has come back twice, without ever leaving the marked second.
  const seen = await seek.evaluate(async (thumb) => {
    const times: number[] = [];
    let loops = 0;
    const until = performance.now() + 25_000;
    while (loops < 2 && performance.now() < until) {
      await new Promise(requestAnimationFrame);
      const time = Number(thumb.getAttribute("aria-valuenow"));
      if (time < times[times.length - 1] - 0.5) loops += 1;
      times.push(time);
    }
    return times;
  });
  const inside = seen.slice(seen.findIndex((time) => time > 4.9));
  expect(Math.min(...inside)).toBeGreaterThan(4.8);
  expect(Math.max(...inside)).toBeLessThan(6.4);
  const loops = inside.filter((time, index) => index > 0 && time < inside[index - 1] - 0.5);
  expect(loops).toHaveLength(2);
});
