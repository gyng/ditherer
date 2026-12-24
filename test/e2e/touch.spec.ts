import { expect, type CDPSession, type Page } from "@playwright/test";
import { openApp, result, test } from "./app";

test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

type Point = [number, number];
/** Fingers as the screen reports them, all of them each time. */
const fingers = async (page: Page) => {
  const session: CDPSession = await page.context().newCDPSession(page);
  const send = (type: "touchStart" | "touchMove" | "touchEnd", points: Point[]) =>
    session.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: points.map(([x, y], id) => ({ x, y, id })),
    });
  return {
    down: (...points: Point[]) => send("touchStart", points),
    move: (...points: Point[]) => send("touchMove", points),
    up: () => send("touchEnd", []),
    pen: (type: "mousePressed" | "mouseMoved" | "mouseReleased", [x, y]: Point) =>
      session.send("Input.dispatchMouseEvent", {
        type,
        x,
        y,
        button: "left",
        buttons: type === "mouseReleased" ? 0 : 1,
        clickCount: 1,
        pointerType: "pen",
        force: 0.5,
      }),
  };
};

const RED = [255, 59, 48];
const red = (page: Page) =>
  result(page).evaluate((canvas: HTMLCanvasElement, [r, g, b]) => {
    const { data } = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
    let found = 0;
    for (let i = 0; i < data.length; i += 4)
      if (data[i] === r && data[i + 1] === g && data[i + 2] === b) found += 1;
    return found;
  }, RED);

const openCanvas = async (page: Page) => {
  await openApp(page);
  await page.keyboard.press("Shift+N");
  const dialog = page.getByRole("dialog", { name: "New canvas" });
  await dialog.getByRole("button", { name: /^Tiny pixels/ }).click();
  await dialog.getByRole("button", { name: "Create" }).click();
  const surface = page.locator("[data-draws]");
  await expect(surface).toBeVisible();
  await expect
    .poll(() => result(page).evaluate((canvas: HTMLCanvasElement) => canvas.width))
    .toBe(32);
  await page.keyboard.press("p");
  const box = (await surface.boundingBox())!;
  return (column: number, row: number): Point => [
    box.x + (box.width * (column + 0.5)) / 32,
    box.y + (box.height * (row + 0.5)) / 32,
  ];
};

test("a finger draws, taps of two and three undo and redo, and holding takes a color", async ({
  page,
}) => {
  const at = await openCanvas(page);
  const touch = await fingers(page);
  await touch.down(at(8, 20));
  await touch.move(at(10, 20));
  await touch.move(at(13, 20));
  await touch.up();
  await expect.poll(() => red(page)).toBe(6);

  await touch.down(at(10, 24), at(20, 24));
  await touch.up();
  await expect.poll(() => red(page)).toBe(0);
  await touch.down(at(8, 24), at(16, 24), at(24, 24));
  await touch.up();
  await expect.poll(() => red(page)).toBe(6);

  // Holding takes the color below, here of the paper, and paints nothing.
  await expect(page.getByRole("button", { name: "Color, #ff3b30" })).toBeAttached();
  await touch.down(at(20, 28));
  await expect(page.getByRole("button", { name: "Color, #ffffff" })).toBeAttached();
  await touch.up();
  await touch.down(at(10, 20));
  await touch.up();
  await expect.poll(() => red(page)).toBe(5);
});

test("two fingers zoom while drawing, and one moves the picture once a pen is in use", async ({
  page,
}) => {
  const at = await openCanvas(page);
  const touch = await fingers(page);
  const left = async () => (await result(page).boundingBox())!.x;
  const width = async () => (await result(page).boundingBox())!.width;
  const before = await width();
  await touch.down(at(12, 16), at(20, 16));
  await touch.move(at(9, 16), at(23, 16));
  await touch.move(at(4, 16), at(28, 16));
  await touch.up();
  await expect.poll(width).toBeGreaterThan(before * 2);
  expect(await red(page)).toBe(0);

  const middle: Point = [195, 200];
  await touch.pen("mousePressed", middle);
  await touch.pen("mouseMoved", [215, 200]);
  await touch.pen("mouseReleased", [215, 200]);
  await expect.poll(() => red(page)).toBeGreaterThan(0);
  const drawn = await red(page);
  const place = await left();
  await touch.down(middle);
  for (const x of [205, 225, 245, 265]) await touch.move([x, 200]);
  await touch.up();
  await expect.poll(left).toBeGreaterThan(place + 30);
  expect(await red(page)).toBe(drawn);

  await page.getByRole("button", { name: "Brush settings" }).click();
  await page.getByRole("switch", { name: "Draw with fingers" }).click();
  await page.keyboard.press("Escape");
  await touch.down(middle);
  await touch.move([195, 240]);
  await touch.up();
  await expect.poll(() => red(page)).toBeGreaterThan(drawn);
});

test("a long press opens the menus of a right click, and a tap still plays", async ({ page }) => {
  await openApp(page, "video:akiyo.mp4");
  const touch = await fingers(page);
  const playing = () =>
    page.getByRole("region", { name: "Playback" }).getByRole("button", { name: "Pause" });
  await expect(playing()).toBeVisible();
  const box = (await result(page).boundingBox())!;
  const middle: Point = [box.x + box.width / 2, box.y + box.height / 2];
  await touch.down(middle);
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  await touch.up();
  await expect(menu).toBeVisible();
  await expect(playing()).toBeAttached();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);

  const thumb = (await page.getByRole("slider", { name: "Position" }).boundingBox())!;
  await touch.down([thumb.x + thumb.width / 2 + 60, thumb.y + thumb.height / 2]);
  await expect(page.getByRole("menu", { name: "Marks" })).toBeVisible();
  await touch.up();
  await page.getByRole("menuitem", { name: /start here/i }).tap();
  await expect(page.getByRole("menu")).toHaveCount(0);

  await touch.down(middle);
  await touch.up();
  await expect(playing()).toHaveCount(0);
});
