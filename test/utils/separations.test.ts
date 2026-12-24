import { describe, expect, it } from "vitest";
import {
  dotted,
  enlarge,
  inksOf,
  printed,
  processPlates,
  spotPlates,
  type Rgb,
} from "utils/separations";

const picture = (width: number, colors: Rgb[]) => {
  const image = new ImageData(width, colors.length / width);
  colors.forEach((color, index) => image.data.set([...color, 255], index * 4));
  return image;
};
const RED: Rgb = [255, 72, 40];
const BLUE: Rgb = [0, 90, 200];
const WHITE: Rgb = [255, 255, 255];

describe("print separations", () => {
  it("finds the colors of a dithered picture, and puts each pixel on one plate", () => {
    const image = picture(3, [RED, WHITE, BLUE, BLUE, RED, RED]);
    const inks = inksOf(image, 4);
    expect(inks).toHaveLength(3);
    expect(inks[0]).toEqual(WHITE);
    const plates = spotPlates(image, inks);
    const total = plates[0].ink.map((_, at) => plates.reduce((sum, { ink }) => sum + ink[at], 0));
    expect([...total]).toEqual(Array(6).fill(255));
    const red = plates.find(({ name }) => name === "#ff4828")!;
    expect([...red.ink]).toEqual([255, 0, 0, 0, 255, 255]);
    // Laid on top of each other they are the picture again.
    expect(printed(plates, 3, 2).data).toEqual(image.data);
  });

  it("stands few inks in for many colors", () => {
    const shades = Array.from({ length: 60 }, (_, at): Rgb =>
      at < 30 ? [200 + at, 10, 10] : [10, 10, 170 + at],
    );
    const inks = inksOf(picture(10, shades), 2);
    expect(inks).toHaveLength(2);
    expect(inks.some(([red, , blue]) => red > 190 && blue < 30)).toBe(true);
    expect(inks.some(([red, , blue]) => blue > 190 && red < 30)).toBe(true);
  });

  it("sees paper where a picture is see-through", () => {
    const image = new ImageData(1, 1);
    expect(inksOf(image, 4)).toEqual([WHITE]);
  });

  it("splits into the four inks of a printer", () => {
    const at = (color: Rgb) => processPlates(picture(1, [color])).map(({ ink }) => ink[0]);
    expect(at([255, 0, 0])).toEqual([0, 255, 255, 0]);
    expect(at([0, 0, 0])).toEqual([0, 0, 0, 255]);
    expect(at(WHITE)).toEqual([0, 0, 0, 0]);
  });

  it.each([26, 128, 220])("keeps a tone of %i when it is made of dots", (tone) => {
    const ink = new Uint8ClampedArray(120 * 120).fill(tone);
    const dots = dotted({ name: "Cyan", color: BLUE, ink }, 120, 120, 8);
    expect(new Set(dots)).toEqual(new Set([0, 255]));
    const mean = dots.reduce((sum, one) => sum + one, 0) / dots.length;
    expect(Math.abs(mean - tone)).toBeLessThan(8);
  });

  it("leaves bare paper and full ink without dots", () => {
    const flat = (tone: number) =>
      dotted({ name: "Black", color: BLUE, ink: new Uint8ClampedArray(400).fill(tone) }, 20, 20, 6);
    expect(new Set(flat(0))).toEqual(new Set([0]));
    expect(new Set(flat(255))).toEqual(new Set([255]));
  });

  it("enlarges in whole pixels", () => {
    expect([...enlarge(new Uint8ClampedArray([1, 2]), 2, 1, 2)]).toEqual([1, 1, 2, 2, 1, 1, 2, 2]);
  });
});
