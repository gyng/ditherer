// @vitest-environment node
import { describe, expect, it } from "vitest";
import { boundsFor, firstOf, flood, pixelsOf, samplesOf, seeded } from "utils/brushes";
import { layField } from "utils/fieldPaint";
import { mixPaint, oilInHand, oilStroke } from "utils/oilPaint";

const image = (rows: string[], colors: Record<string, number[]>) => {
  const width = rows[0].length;
  const data = new Uint8ClampedArray(rows.flatMap((row) => [...row].flatMap((c) => colors[c])));
  return { data, width, height: rows.length } as ImageData;
};

describe("the pixel pencil", () => {
  it("leaves no gap between two places, however far apart", () => {
    const cells = pixelsOf([0.01, 0.01, 0.99, 0.6], 32, 32);
    expect(cells[0]).toEqual([0, 0]);
    expect(cells[cells.length - 1]).toEqual([31, 19]);
    for (let index = 1; index < cells.length; index += 1) {
      const [[x, y], [beforeX, beforeY]] = [cells[index], cells[index - 1]];
      expect(Math.max(Math.abs(x - beforeX), Math.abs(y - beforeY))).toBe(1);
    }
  });

  it("goes around a corner without a double step", () => {
    const at = (cell: number) => (cell + 0.5) / 8;
    expect(pixelsOf([at(1), at(1), at(2), at(1), at(2), at(2)], 8, 8)).toEqual([
      [1, 1],
      [2, 2],
    ]);
  });

  it("puts a wide pencil around the pixel pointed at", () => {
    expect([1, 2, 3, 4].map((across) => firstOf(10, across))).toEqual([10, 10, 9, 9]);
  });
});

describe("filling", () => {
  const colors = { ".": [0, 0, 0, 0], "#": [0, 0, 0, 255], r: [255, 0, 0, 255] };

  it("stays inside the lines", () => {
    const picture = image([".....", ".###.", ".#.#.", ".###.", "....."], colors);
    expect(flood(picture, 2.5, 2.5, "#ff0000")).toBe(true);
    expect(picture).toEqual(image([".....", ".###.", ".#r#.", ".###.", "....."], colors));
  });

  it("does nothing outside the picture", () => {
    expect(flood(image(["."], colors), 4, 0, "#ff0000")).toBe(false);
  });
});

describe("oil paint", () => {
  it("mixes blue and yellow to a green, and leaves a color alone that has nothing to mix", () => {
    const [red, green, blue] = mixPaint([0, 90, 200], [255, 220, 0], 0.5);
    expect(green).toBeGreaterThan(red);
    expect(green).toBeGreaterThan(blue);
    expect(mixPaint([10, 20, 30], [200, 200, 200], 0)).toEqual([10, 20, 30]);
  });
});

describe("a stroke of oil paint", () => {
  // Not in Node.
  globalThis.ImageData ??= class {
    data: Uint8ClampedArray;
    constructor(
      public width: number,
      public height: number,
    ) {
      this.data = new Uint8ClampedArray(width * height * 4);
    }
  } as unknown as typeof ImageData;
  const paint = (load: number, wet: ImageData | null = null) => {
    const bounds = { left: 0, top: 0, columns: 400, rows: 60 };
    const under = wet && { data: wet.data, bounds };
    return oilStroke(
      samplesOf([0.05, 0.5, 0.95, 0.5], undefined, 400, 60, 1),
      15,
      { left: 0, top: 0, columns: 400, rows: 60 },
      { color: [0, 90, 200], load, mix: 0.6, random: seeded(3), grainAt: () => 0.5 },
      under,
    )!;
  };
  /** The mean color of the painted pixels in a part of the length, and how many there are. */
  const partOf = ({ image, left }: ReturnType<typeof paint>, from: number, to: number) => {
    const sum = [0, 0, 0, 0];
    for (let at = 0; at < image.data.length; at += 4) {
      const x = ((at / 4) % image.width) + left;
      if (image.data[at + 3] < 128 || x < from * 400 || x > to * 400) continue;
      [0, 1, 2].forEach((part) => (sum[part] += image.data[at + part]));
      sum[3] += 1;
    }
    return { red: sum[0] / sum[3], green: sum[1] / sum[3], blue: sum[2] / sum[3], count: sum[3] };
  };

  it("is the same each time, and leaves no holes with much paint", () => {
    const stroke = paint(1);
    expect(stroke.image.data).toEqual(paint(1).image.data);
    expect(partOf(stroke, 0.4, 0.6).count).toBeGreaterThan(80 * 24);
  });

  it("in hand, comes out as if painted at once, but for its end", () => {
    const points = Array.from({ length: 40 }, (_, at) => [0.05 + at * 0.02, 0.5]).flat();
    const whole60 = { left: 0, top: 0, columns: 400, rows: 60 };
    const until = (count: number) =>
      samplesOf(points.slice(0, count * 2), undefined, 400, 60, 1, true);
    const oil = () => ({
      color: [0, 90, 200] as [number, number, number],
      load: 0.5,
      mix: 0,
      random: seeded(3),
      grainAt: () => 0.5,
    });
    /** Either on the whole picture, or on pixels that are added as it goes. */
    const picture = (steps: number[], grows = false) => {
      let bounds = grows ? boundsFor(until(steps[0]), 18, whole60) : whole60;
      const goOn = oilInHand(until(steps[0]), 15, bounds, oil(), null)!;
      const whole = new Uint8ClampedArray(400 * 60 * 4);
      for (const count of steps) {
        const next = grows ? boundsFor(until(count), 18, whole60, bounds) : bounds;
        const part = goOn(until(count), next === bounds ? undefined : next);
        bounds = next;
        if (!part) continue;
        const { image, left, top } = part;
        for (let row = 0; row < image.height; row += 1)
          whole.set(
            image.data.subarray(row * image.width * 4, (row + 1) * image.width * 4),
            ((top + row) * 400 + left) * 4,
          );
      }
      return whole;
    };
    expect(picture([5, 6, 11, 25, 26, 40])).toEqual(picture([40]));
    expect(picture([5, 6, 11, 25, 26, 40], true)).toEqual(picture([40]));
    expect(boundsFor(until(5), 18, whole60).columns).toBeLessThan(250);
    expect(oilInHand(until(3), 100, whole60, oil(), null)).toBeNull();
  });

  it("runs dry with little paint", () => {
    const stroke = paint(0.05);
    expect(partOf(stroke, 0.7, 0.9).count).toBeLessThan(partOf(stroke, 0.15, 0.35).count / 2);
  });

  it("takes up yellow below it and turns green", () => {
    const yellow = new ImageData(400, 60);
    for (let at = 0; at < yellow.data.length; at += 4) yellow.data.set([255, 212, 0, 255], at);
    const { red, green, blue } = partOf(paint(0.5, yellow), 0.6, 0.9);
    expect(green).toBeGreaterThan(blue);
    expect(green).toBeGreaterThan(red);
  });
});

describe("watercolor", () => {
  const wash = () =>
    layField(
      20,
      { left: 0, top: 0, columns: 200, rows: 60 },
      {
        medium: "watercolor",
        color: [28, 95, 184],
        load: 0.5,
        mix: 0.4,
        density: 0.5,
        random: seeded(3),
        grainAt: () => 0.5,
        dot: 1,
      },
    );
  const line = samplesOf([0.2, 0.5, 0.8, 0.5], undefined, 200, 60, 2);

  it("pools at the rim, and does not darken where a stroke crosses itself", () => {
    const [once, twice] = [wash(), wash()];
    once.paint(line);
    twice.paint([...line, ...line]);
    const picture = once.picture()!;
    expect(twice.picture()!.image.data).toEqual(picture.image.data);
    const { image } = picture;
    const covers = Array.from(
      { length: image.height },
      (_, row) => image.data[(row * image.width + Math.floor(image.width / 2)) * 4 + 3],
    ).filter((cover) => cover > 0);
    const middle = covers[Math.floor(covers.length / 2)];
    expect(middle).toBeLessThan(255);
    expect(Math.max(...covers.slice(0, 6))).toBeGreaterThan(middle);
  });

  it("paints only what is new when it goes on", () => {
    const stroke = wash();
    stroke.paint(line);
    expect(stroke.picture()).not.toBeNull();
    expect(stroke.picture()).toBeNull();
    stroke.paint([{ x: 180, y: 30, pressure: 1, angle: 0 }]);
    expect(stroke.picture()!.left).toBeGreaterThanOrEqual(160);
  });
});

it("spaces a stroke evenly, with pressure between that of its points", () => {
  const samples = samplesOf([0, 0.5, 1, 0.5], [0.2, 1], 100, 100, 10);
  expect(samples.map(({ x }) => Math.round(x))).toEqual([
    0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100,
  ]);
  expect(samples[5].pressure).toBeCloseTo(0.6);
});

it("gives the same chance for the same seed", () => {
  const [one, other] = [seeded(5), seeded(5)];
  expect([one(), one()]).toEqual([other(), other()]);
  expect(seeded(6)()).not.toBe(seeded(5)());
});
