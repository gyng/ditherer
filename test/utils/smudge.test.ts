// @vitest-environment node
import { expect, it } from "vitest";
import { smudge } from "utils/smudge";

const WIDTH = 40;
/** Red on the left half, and nothing on the right. */
const half = () => {
  const data = new Uint8ClampedArray(WIDTH * 20 * 4);
  for (let index = 0; index < data.length; index += 4)
    if ((index / 4) % WIDTH < 20) data.set([255, 0, 0, 255], index);
  return { data, width: WIDTH, height: 20 } as ImageData;
};
const path = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, index) => ({
    x: from + index,
    y: 10,
    pressure: 1,
    angle: 0,
  }));
const at = ({ data }: ImageData, x: number, y: number) => [
  ...data.slice((y * WIDTH + x) * 4, (y * WIDTH + x) * 4 + 4),
];

it("drags color along without darkening it, and leaves the rest", () => {
  const picture = half();
  smudge(picture, path(12, 38), 5, 0.4, 0, 0);
  const [red, green, blue, cover] = at(picture, 30, 10);
  expect(cover).toBeGreaterThan(40);
  expect(cover).toBeLessThan(255);
  expect([red, green, blue]).toEqual([255, 0, 0]);
  expect(at(picture, 24, 1)).toEqual([0, 0, 0, 0]);
  expect(at(picture, 2, 10)).toEqual([255, 0, 0, 255]);
});

it("drags farther the stronger it is", () => {
  const [weak, strong] = [half(), half()];
  smudge(weak, path(14, 30), 5, 0.1, 0, 0);
  smudge(strong, path(14, 30), 5, 1, 0, 0);
  expect(at(strong, 28, 10)[3]).toBeGreaterThan(at(weak, 28, 10)[3]);
});

it("can leave the canvas", () => {
  const picture = half();
  expect(() => smudge(picture, path(-20, 60), 5, 1, 3, 4)).not.toThrow();
});
