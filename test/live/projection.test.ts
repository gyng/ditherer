// @vitest-environment node
import { it, expect } from "vitest";
import {
  homography,
  toSurface,
  upright,
  project,
  fitPlane,
  unit,
  readSurfaces,
  surface,
  type Point,
} from "@src/live/projection";
import { dots, lit, detect, decode, strengths } from "@src/live/calibration";
const corners: Point[] = [
  [0.14, 0.15],
  [0.91, 0.09],
  [0.78, 0.82],
  [0.2, 0.95],
];
const size = { width: 1920, height: 1080 };
it("maps perspective in both directions and refuses folds and malformed masks", () => {
  const h = homography(unit, corners),
    back = toSurface(corners);
  expect(upright(corners.slice().reverse())).toEqual(corners);
  expect(upright([...corners.slice(1), corners[0]])).toEqual(corners);
  const p = project(h, [0.5, 0.5]);
  expect(p[1]).not.toBeCloseTo(0.5025, 2);
  expect(project(back, p)[0]).toBeCloseTo(0.5, 8);
  for (const bad of [
    { corners: [unit[0], unit[2], unit[1], unit[3]] },
    { corners: [...unit.slice(1), [NaN, 0]] },
    { mask: [[0, 0]] },
    { crop: [0, 0, 2, 1] },
    { source: "camera" },
    { script: true },
    { edges: [1, 0, 0, 0] },
  ])
    expect(() => readSurfaces([{ ...surface(), ...bad }])).toThrow();
  expect(() => readSurfaces(Array(7).fill(surface()))).toThrow();
});
it.each(["normal", "mirrored", "rotated"])(
  "recovers %s dim noisy blurred dots with uneven light, occlusion, distortion and 20 percent outliers",
  (mode) => {
    const h = homography(unit, corners),
      w = 800,
      height = 600;
    function camera(p: Point): Point {
      const [x, y] = project(h, p),
        k = 1 + 0.022 * ((x - 0.5) ** 2 + (y - 0.5) ** 2);
      const a = 0.5 + (x - 0.5) * k,
        b = 0.5 + (y - 0.5) * k;
      return mode === "normal" ? [a, b] : mode === "mirrored" ? [1 - a, b] : [b, 1 - a];
    }
    function frame(bit: number) {
      const img = new Uint8Array(w * height);
      for (let i = 0; i < img.length; i++)
        img[i] = 35 + Math.floor((i / img.length) * 20) + ((i * 13) % 5);
      dots.forEach((p, id) => {
        if (!lit(id, bit) || (p[0] < 0.21 && p[1] < 0.6)) return;
        const [a, b] = camera(p),
          x = a * w,
          y = b * height;
        for (let j = Math.floor(y) - 6; j <= y + 6; j++)
          for (let i = Math.floor(x) - 6; i <= x + 6; i++)
            img[j * w + i] += Math.round(
              (43 + 38 * a) *
                (1 + 0.14 * Math.sin(bit)) *
                Math.exp(-((i - x) ** 2 + (j - y) ** 2) / 12),
            );
      });
      return img;
    }
    const dark = frame(-2),
      all = frame(-1),
      points = detect(dark, all, w, height);
    const values = (bit: number) => strengths(points, frame(bit), w, height);
    const pairs = decode(
      points,
      Array.from({ length: 8 }, (_, i) => values(i)),
    );
    expect(pairs.length).toBeGreaterThan(140);
    pairs.forEach((p, i) => {
      if (i % 5 === 0) p.output = [0.34, 0.52];
    });
    const fit = fitPlane(pairs, size);
    const errors = dots.map((p) => {
      const [x, y] = project(fit.matrix, camera(p));
      return Math.hypot((x - p[0]) * 1920, (y - p[1]) * 1080);
    });
    console.log(mode, "fit RMS and worst grid error (px)", fit.rms, Math.max(...errors));
    expect(fit.rms).toBeLessThan(3);
    expect(Math.max(...errors)).toBeLessThan(8);
    expect(() => fitPlane(pairs.slice(0, 6), size)).toThrow();
    expect(() =>
      fitPlane(
        pairs.map((p, i) => ({ ...p, output: dots[(i * 73) % 192] })),
        size,
      ),
    ).toThrow();
  },
);
it("fits separate planes from the same scan and waits for a new bit before decoding", async () => {
  const { arrived } = await import("@src/live/scan");
  const prior = [0, 1, 0, 1, 0, 1];
  expect(arrived(prior, prior, false)).toBe(false);
  expect(arrived([1, 0, 1, 0, 1, 0], prior, false)).toBe(true);
  const pairs = dots.map((camera) => ({
    camera,
    output: [camera[0], camera[1] * (camera[0] < 0.5 ? 0.65 : 0.91)] as Point,
  }));
  expect(() => fitPlane(pairs, size)).toThrow();
  expect(() =>
    fitPlane(
      pairs.filter((p) => p.camera[0] < 0.2),
      size,
      unit,
    ),
  ).toThrow(/cover too little/);
  for (const left of [0, 0.5]) {
    const fit = fitPlane(
      pairs,
      size,
      unit.map(([x, y]) => [left + x * 0.5, y]),
    );
    expect(fit.rms).toBeLessThan(0.01);
    expect(project(fit.matrix, [left + 0.2, 1])[1]).toBeCloseTo(left ? 0.91 : 0.65);
  }
});
