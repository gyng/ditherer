// @vitest-environment node
import { describe, expect, it } from "vitest";
import { colorPanes, planGlass } from "../../packages/ditherer-filters/src/utils/glassPanes";

const WIDTH = 60;
const HEIGHT = 40;
const options = { size: 12, follow: 0.7, irregularity: 0.6, seed: 42 };

const picture = (colorAt: (x: number, y: number) => number[]) => {
  const rgba = new Uint8ClampedArray(WIDTH * HEIGHT * 4);
  for (let i = 0; i < WIDTH * HEIGHT; i++)
    rgba.set(colorAt(i % WIDTH, Math.floor(i / WIDTH)), i * 4);
  return rgba;
};
const RED = [220, 30, 30, 255];
const BLUE = [30, 60, 220, 255];
const disk = picture((x, y) => (Math.hypot(x - 30, y - 20) < 13 ? RED : BLUE));

describe("planGlass", () => {
  it("puts lead on the outlines, so that no pane has two colors", () => {
    const { panes, count } = planGlass(disk, WIDTH, HEIGHT, options);
    const red = new Float64Array(count);
    const area = new Float64Array(count);
    panes.forEach((pane, i) => {
      area[pane]++;
      if (disk[i * 4] === RED[0]) red[pane]++;
    });
    const mixed = Array.from(area, (all, pane) => Math.min(red[pane], all - red[pane]));
    expect(mixed.reduce((a, b) => a + b, 0)).toBeLessThan(WIDTH * HEIGHT * 0.02);
  });

  it("cuts large shapes to size, and leaves no splinters", () => {
    const { panes, count } = planGlass(
      picture(() => BLUE),
      WIDTH,
      HEIGHT,
      options,
    );
    const area = new Float64Array(count);
    for (const pane of panes) area[pane]++;
    expect(count).toBeGreaterThan(5);
    expect(Math.max(...area)).toBeLessThan(12 * 12 * 4);
    expect(Math.min(...area)).toBeGreaterThan(12);
  });

  it("numbers panes of one color unlike the ones beside them", () => {
    const { panes, tones } = planGlass(
      picture(() => BLUE),
      WIDTH,
      HEIGHT,
      options,
    );
    let least = 255;
    for (let i = 0; i < panes.length; i++) {
      const right = i % WIDTH < WIDTH - 1 ? panes[i + 1] : panes[i];
      const below = panes[i + WIDTH] ?? panes[i];
      for (const other of [right, below])
        if (other !== panes[i]) least = Math.min(least, Math.abs(tones[other] - tones[panes[i]]));
    }
    expect(least).toBeGreaterThanOrEqual(10);
  });

  it("gives the same window for the same picture", () => {
    expect(planGlass(disk, WIDTH, HEIGHT, options)).toEqual(
      planGlass(disk, WIDTH, HEIGHT, options),
    );
  });

  it.each([
    [1, 1],
    [1, 40],
    [50, 1],
  ])("plans a picture of %i by %i", (width, height) => {
    const plan = planGlass(new Uint8ClampedArray(width * height * 4), width, height, options);
    expect(plan.count).toBeGreaterThan(0);
  });

  it("colors panes without what is cut out", () => {
    const plan = {
      width: 2,
      height: 1,
      panes: Uint16Array.from([0, 0]),
      count: 1,
      tones: Uint8Array.of(9),
    };
    const colors = colorPanes(plan, Uint8ClampedArray.from([200, 100, 50, 255, 0, 0, 0, 0]));
    expect(Array.from(colors)).toEqual([200, 100, 50, 9]);
  });
});
