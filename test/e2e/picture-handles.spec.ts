import { expect } from "@playwright/test";
import { PHONE, addButton, openApp, pickFilter, playback, result, test } from "./app";

test("a light is dragged over the picture, and moved with the arrow keys", async ({ page }) => {
  await openApp(page, "image:pepper.png");
  await addButton(page).click();
  await pickFilter(page, "Relight");
  const across = page.getByRole("slider", { name: "Light across" });
  const down = page.getByRole("slider", { name: "Light down" });
  await expect(across).toBeVisible();
  const picture = result(page);
  const box = (await picture.boundingBox())!;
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
  // While it is open, a click elsewhere only closes it.
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Animate", exact: true })).toHaveCount(0);

  const center = page.getByRole("button", { name: "Center", exact: true });
  const play = playback(page).getByRole("button", { name: "Play", exact: true });
  await center.press("Shift+ArrowRight");
  const across = page.getByRole("slider", { name: "Center x" });
  await expect(across).toHaveAttribute("aria-valuenow", "0.6");
  await expect(key).toHaveAttribute("aria-pressed", "true");

  // A press that does not move the dot is one on the picture.
  await expect(play).toBeVisible();
  await center.click();
  await expect(pause).toBeVisible();
  await expect(across).toHaveAttribute("aria-valuenow", "0.6");
});

test("a press on the dot closes a menu without playing, and Space pans", async ({ page }) => {
  await openApp(page, "video:akiyo.mp4");
  await addButton(page).click();
  await pickFilter(page, "Swirl");
  const center = page.getByRole("button", { name: "Center", exact: true });
  const pause = playback(page).getByRole("button", { name: "Pause", exact: true });
  const box = (await center.boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];

  await page.mouse.click(x + 90, y + 40, { button: "right" });
  await expect(page.getByRole("menu")).toBeVisible();
  await page.mouse.click(x, y);
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(pause).toBeVisible();
  await page.mouse.click(x, y);
  await expect(playback(page).getByRole("button", { name: "Play", exact: true })).toBeVisible();

  await page.keyboard.down("Space");
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 60, y, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.up("Space");
  await expect(page.getByRole("slider", { name: "Center x" })).toHaveAttribute(
    "aria-valuenow",
    "0.5",
  );
});

test.describe("on a phone", () => {
  test.use({ viewport: PHONE, hasTouch: true, isMobile: true });

  test("a pinch that begins on a dot zooms and leaves the dot alone", async ({ page }) => {
    await openApp(page, "image:pepper.png");
    await addButton(page).click();
    await pickFilter(page, "Swirl");
    const box = (await page.getByRole("button", { name: "Center", exact: true }).boundingBox())!;
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    const wide = async () => (await result(page).boundingBox())!.width;
    const before = await wide();
    const session = await page.context().newCDPSession(page);
    const touch = (type: string, points: number[][]) =>
      session.send("Input.dispatchTouchEvent", {
        type: type as "touchStart",
        touchPoints: points.map(([px, py], id) => ({ x: px, y: py, id })),
      });
    await touch("touchStart", [[x, y]]);
    await touch("touchMove", [[x + 12, y]]);
    await touch("touchStart", [
      [x + 12, y],
      [x + 60, y],
    ]);
    for (let by = 10; by <= 60; by += 10)
      await touch("touchMove", [
        [x + 12 - by, y],
        [x + 60 + by, y],
      ]);
    await touch("touchEnd", []);
    await expect.poll(wide).toBeGreaterThan(before * 1.3);
    await expect(page.getByRole("slider", { name: "Center x" })).toHaveAttribute(
      "aria-valuenow",
      "0.5",
    );
  });
});

test("dragging with the right button turns the camera, and a right click keeps its menu", async ({
  page,
}) => {
  await openApp(page, "image:pepper.png");
  await addButton(page).click();
  await pickFilter(page, "Voxel Landscape");
  const yaw = page.getByRole("slider", { name: "Yaw" });
  const pitch = page.getByRole("slider", { name: "Pitch" });
  await expect(yaw).toHaveAttribute("aria-valuenow", "28");
  const box = (await result(page).boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];

  await page.mouse.move(x, y);
  await page.mouse.down({ button: "right" });
  await page.mouse.move(x - box.width / 4, y + box.height / 7, { steps: 5 });
  await page.mouse.up({ button: "right" });
  await expect
    .poll(async () => Number(await yaw.getAttribute("aria-valuenow")))
    .toBeCloseTo(73, -1);
  await expect
    .poll(async () => Number(await pitch.getAttribute("aria-valuenow")))
    .toBeGreaterThan(40);
  await expect(page.getByRole("menu")).toHaveCount(0);

  const turned = await yaw.getAttribute("aria-valuenow");
  await page.waitForFunction(() => new Promise((done) => setTimeout(() => done(true), 150)));
  await page.mouse.click(x, y, { button: "right" });
  await expect(page.getByRole("menu")).toBeVisible();
  await expect(yaw).toHaveAttribute("aria-valuenow", turned!);
});
