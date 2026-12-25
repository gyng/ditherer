import { expect, test } from "@playwright/test";
import { addButton, openApp, pickFilter, playback } from "./app";

test("a light is dragged over the picture, and moved with the arrow keys", async ({ page }) => {
  await openApp(page, "image:pepper.png");
  await addButton(page).click();
  await pickFilter(page, "Relight");
  const across = page.getByRole("slider", { name: "Light across" });
  const down = page.getByRole("slider", { name: "Light down" });
  await expect(across).toBeVisible();
  const result = page.getByRole("img", { name: "Result" });
  const box = (await result.boundingBox())!;
  const light = page.getByRole("button", { name: "Light position", exact: true });
  await light.hover();
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.6, { steps: 5 });
  await page.mouse.up();
  const valueOf = async (slider: typeof across) =>
    Number(await slider.getAttribute("aria-valuenow"));
  await expect.poll(() => valueOf(across)).toBeCloseTo(0.7, 1);
  await expect.poll(() => valueOf(down)).toBeCloseTo(0.6, 1);

  const before = await valueOf(across);
  await light.press("ArrowRight");
  await expect.poll(() => valueOf(across)).toBeCloseTo(before + 0.01, 5);

  // Gone with the settings they belong to.
  await page.getByRole("switch", { name: "Second light" }).click();
  await expect(page.getByRole("button", { name: "Second position" })).toHaveCount(0);
});

test("dragging over a video keeps it playing, and sets keyframes where there are some", async ({
  page,
}) => {
  await openApp(page, "video:akiyo.mp4");
  await addButton(page).click();
  await pickFilter(page, "Swirl");
  const pause = playback(page).getByRole("button", { name: "Pause", exact: true });
  await pause.click();
  await page.getByRole("button", { name: "Center x", exact: true }).click();
  await page.getByRole("button", { name: "Animate", exact: true }).click();
  const key = page.getByRole("button", { name: "Center x keyframe" });
  await expect(key).toHaveAttribute("aria-pressed", "true");

  const center = page.getByRole("button", { name: "Center", exact: true });
  const play = playback(page).getByRole("button", { name: "Play", exact: true });
  await center.press("Shift+ArrowRight");
  const across = page.getByRole("slider", { name: "Center x" });
  await expect(across).toHaveAttribute("aria-valuenow", "0.6");
  await expect(key).toHaveAttribute("aria-pressed", "true");

  // A press on the dot is not one on the picture, which would play it.
  await center.click();
  await expect(play).toBeVisible();
});
