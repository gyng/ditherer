import { expect, test } from "@playwright/test";
import { addButton, openApp, pickFilter } from "./app";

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
