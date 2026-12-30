import { filterList } from "@gyng/ditherer-filters";
import { canvasPixels } from "../fixtures";
import type { CheckResult } from "../types";

type Color = number | number[];
type Drawn = { width: number; height: number; at: (x: number, y: number, c?: number) => number };

const near = (value: number, wanted: number, by = 1) => Math.abs(value - wanted) <= by;
const count = (length: number, holds: (i: number) => boolean) =>
  Array.from({ length }, (_, i) => holds(i)).filter(Boolean).length;

async function draw(
  name: string,
  [width, height]: [number, number],
  picture: (x: number, y: number) => Color,
  options: Record<string, unknown> = {},
): Promise<Drawn> {
  const filter = filterList.find(({ displayName }) => displayName === name)?.filter;
  if (!filter) throw Error(`${name} is missing`);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const image = new ImageData(width, height);
  for (let i = 0; i < width * height; i++) {
    const color = picture(i % width, Math.floor(i / width));
    image.data.set(typeof color === "number" ? [color, color, color, 255] : color, i * 4);
  }
  canvas.getContext("2d", { willReadFrequently: true })!.putImageData(image, 0, 0);
  const out = (await filter.func(canvas, {
    ...filter.defaults,
    _frameIndex: 0,
    _webglAcceleration: true,
    ...options,
  })) as HTMLCanvasElement;
  const pixels = canvasPixels(out);
  if (!pixels) throw Error(`${name} readback failed`);
  return {
    width: out.width,
    height: out.height,
    at: (x, y, c = 0) => pixels[4 * (y * out.width + x) + c],
  };
}

/** How alike a picture is to itself moved by (dx, dy). 1 is the same, 0 is unrelated. */
function likeness({ width, height, at }: Drawn, dx: number, dy: number) {
  let mean = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) mean += at(x, y);
  mean /= width * height;
  let shared = 0;
  let power = 0;
  for (let y = 0; y < height - dy; y++)
    for (let x = 0; x < width - dx; x++) {
      const here = at(x, y) - mean;
      shared += here * (at(x + dx, y + dy) - mean);
      power += here * here;
    }
  return shared / power;
}

const GOLD = [240, 200, 40, 255];
const CLEAR = [0, 0, 0, 0];

export async function runSpatialContracts(): Promise<CheckResult> {
  const errors: string[] = [];
  const check = (holds: boolean, name: string, reason: string) => {
    if (!holds) errors.push(`${name}: ${reason}`);
  };
  const isGold = (d: Drawn, x: number, y: number, by: number) =>
    [0, 1, 2].every((c) => near(d.at(x, y, c), GOLD[c], by));

  // A single white pixel must come back as the kernel itself.
  const dot = (x: number, y: number) => (x === 10 && y === 8 ? 255 : 0);
  let name = "Gaussian blur";
  let out = await draw(name, [23, 17], dot, { sigma: 1 });
  const bell = [0, 1, 2, 3].map((d) => Math.exp((-d * d) / 2));
  const total = bell[0] + 2 * (bell[1] + bell[2] + bell[3]);
  for (const [dx, dy] of [
    [0, 0],
    [1, 0],
    [0, 1],
    [-1, -1],
    [2, 0],
    [0, -2],
  ])
    // prettier-ignore
    check(
      near(
        out.at(10 + dx, 8 + dy),
        (255 * bell[Math.abs(dx)] * bell[Math.abs(dy)]) / (total * total),
      ),
      name,
      `wrong weight at ${dx},${dy}`,
    );

  // Each of the three rows and columns spans two steps of the ramp, so a slope
  // of 4 moves 128 by 3 * 2 * 4 along the light and by nothing across it. It rises
  // to the right, so light from the left (180 degrees) is what brightens it.
  name = "Emboss";
  for (const [angle, wanted] of [
    [0, 104],
    [90, 128],
    [180, 152],
  ]) {
    out = await draw(name, [21, 9], (x) => 40 + 4 * x, { angle });
    check(near(out.at(10, 4), wanted), name, `ramp gave ${out.at(10, 4)} at ${angle} degrees`);
  }

  name = "Dilate / Erode";
  out = await draw(name, [23, 17], dot, { mode: "DILATE", radius: 3 });
  check(
    count(23 * 17, (i) => {
      const x = i % 23;
      const y = Math.floor(i / 23);
      return out.at(x, y) === ((x - 10) ** 2 + (y - 8) ** 2 <= 9 ? 255 : 0);
    }) ===
      23 * 17,
    name,
    "a dot did not grow into a disk",
  );
  // Black and empty are equally dark, so neither may move.
  const box = (x: number, y: number) => x >= 7 && x < 15 && y >= 5 && y < 12;
  out = await draw(name, [23, 17], (x, y) => (box(x, y) ? [0, 0, 0, 255] : CLEAR), { radius: 3 });
  check(
    count(23 * 17, (i) => {
      const x = i % 23;
      const y = Math.floor(i / 23);
      return out.at(x, y, 3) === (box(x, y) ? 255 : 0);
    }) ===
      23 * 17,
    name,
    "a black shape moved on a transparent picture",
  );

  name = "Kuwahara";
  out = await draw(name, [21, 15], (x, y) => (x === 4 && y === 7 ? 90 : x < 10 ? 60 : 200), {
    radius: 3,
  });
  check(out.at(9, 3) === 60 && out.at(10, 3) === 200, name, "a step did not stay sharp");
  check(out.at(4, 7) < 64, name, "a speck was not smoothed");
  out = await draw(name, [21, 15], (_, y) => (y === 7 ? GOLD : CLEAR), { radius: 3 });
  check(isGold(out, 10, 7, 1), name, `a line on nothing darkened to ${out.at(10, 7)}`);

  // The line lies on the dark side of a step. The wider blur sets how far it
  // reaches, at any ratio: at sigma 5, 6 gives twice the width that 3 does.
  name = "Line art";
  const inked = async (options: Record<string, unknown>) => {
    const d = await draw(name, [161, 5], (x) => (x < 80 ? 60 : 190), {
      lineWidth: 1,
      cleanupRadius: 0,
      ...options,
    });
    return [count(80, (x) => d.at(x, 2) < 128), count(81, (x) => d.at(80 + x, 2) < 128)];
  };
  for (const mode of ["XDOG", "FDOG"]) {
    const [dark, light] = await inked({ mode, sigma: 1, k: 1.6 });
    check(dark >= 1 && dark <= 4 && light === 0, name, `${mode} drew ${dark} and ${light}`);
  }
  const [narrow] = await inked({ sigma: 5, k: 3 });
  const [wide] = await inked({ sigma: 5, k: 6 });
  check(wide > narrow * 1.6, name, `ratio 6 gave ${wide} pixels and ratio 3 ${narrow}`);

  // Three bands are 0, 127.5 and 255. A step inks one pixel on each side.
  name = "Toon / Cel Shade";
  out = await draw(name, [20, 9], (x) => (x < 10 ? 50 : 140), { levels: 3, lineColor: [9, 9, 9] });
  const toon = Array.from({ length: 6 }, (_, i) => out.at(7 + i, 0));
  check(
    [0, 0, 9, 9, 127.5, 127.5].every((v, i) => near(toon[i], v)),
    name,
    `step became ${toon.join()}`,
  );

  // Half way between two widths, the pixel that the wider one adds is half inked.
  for (const [lineWidth, added] of [
    [1, 127.5],
    [1.5, (127.5 + 9) / 2],
    [2, 9],
  ]) {
    out = await draw(name, [20, 9], (x) => (x < 10 ? 50 : 140), {
      levels: 3,
      lineColor: [9, 9, 9],
      lineWidth,
    });
    check(near(out.at(11, 4), added), name, `width ${lineWidth} added ${out.at(11, 4)}`);
  }
  // The CPU outline must reach the frame like the one of the shader.
  out = await draw(name, [20, 9], (x) => (x < 10 ? 50 : 140), {
    lineColor: [9, 9, 9],
    _webglAcceleration: false,
  });
  check(near(out.at(9, 0), 9) && near(out.at(9, 8), 9), name, "CPU outline stops at the frame");

  // Scale2x cuts the corner of an L, and leaves a plain edge as it is.
  name = "Pixel art upscale";
  const ell = (x: number, y: number) => (x < 2 || y < 2 ? 1 : 0);
  for (const [label, on, off, c] of [
    ["white", 255, 0, 0],
    ["black outline", [0, 0, 0, 255], CLEAR, 3],
  ] as const) {
    const art = (x: number, y: number) => (ell(x, y) ? on : off) as Color;
    out = await draw(name, [5, 4], art, { pixelSize: 1, tolerance: 0 });
    const wrong = count(80, (i) => {
      const x = i % 10;
      const y = Math.floor(i / 10);
      // Only the pixel in the bend has two like neighbours beside two others.
      const filled = ell(x >> 1, y >> 1) || (x === 4 && y === 4);
      return out.at(x, y, c) !== (filled ? 255 : 0);
    });
    check(out.width === 10 && out.height === 8 && wrong === 0, name, `${label}: ${wrong} wrong`);
  }

  // Brightness changes only from left to right, so contours run up and down.
  // Neighbouring noise is unrelated: 0.3 is far above its chance likeness.
  const stripes = (x: number) => 128 + 60 * Math.sin(x * 0.35);
  for (const [line, options] of [
    ["Line Integral Convolution", { colorFromSource: false }],
    ["Flow Crosshatch", { t1: 1, t2: 0 }],
  ] as const) {
    const down = await draw(line, [96, 80], stripes, options);
    const across = await draw(line, [80, 96], (_, y) => stripes(y), options);
    for (const [d, dx, dy] of [
      [down, 0, 4],
      [across, 4, 0],
    ] as const)
      check(
        likeness(d, dx, dy) > 0.5 && Math.abs(likeness(d, dy, dx)) < 0.3,
        line,
        "strokes do not follow the contours",
      );
  }

  // With the rest off, a white column splits evenly: red to its right, blue to its left.
  name = "Deep fry";
  for (const [chromaShift, reach] of [
    [0.5, 1],
    [2, 2],
    [2.5, 3],
  ]) {
    out = await draw(name, [17, 5], (x) => (x === 8 ? 255 : 0), {
      chromaShift,
      contrast: 1,
      saturation: 1,
      posterize: 64,
      blockiness: 0,
      noise: 0,
      sharpness: 0,
      glow: 0,
      warmth: 0,
    });
    check(
      out.at(8 + reach, 2, 0) > 200 && out.at(8 - reach, 2, 2) > 200 && out.at(8, 2, 1) > 200,
      name,
      `red and blue moved unevenly at ${chromaShift}`,
    );
  }

  // Half of the error goes on, a quarter to the next pixel and a quarter to
  // the third, so a flat tone gives the same line of pixels everywhere.
  for (const [stripe, horizontal] of [
    ["Stripe (horizontal)", true],
    ["Stripe (vertical)", false],
  ] as const) {
    out = await draw(stripe, [16, 16], () => 100, { serpentine: false });
    const left: number[] = [];
    let wrong = 0;
    for (let i = 0; i < 16; i++) {
      const value = 100 + ((left[i - 1] ?? 0) + (left[i - 3] ?? 0)) / 4;
      const shown = value >= 127.5 ? 255 : 0;
      left.push(value - shown);
      for (let j = 0; j < 16; j++)
        if ((horizontal ? out.at(j, i) : out.at(i, j)) !== shown) wrong++;
    }
    check(wrong === 0, stripe, `${wrong} pixels off the recurrence`);
  }

  // At 0 degrees the pattern repeats after one line down and two along.
  name = "Zigzag";
  // Lines are 0.8 of their spacing wide in black, however tall the zigzag is.
  // Broken lines would leave gaps, and so less ink.
  for (const [lineSpacing, amplitude] of [
    [5, 3],
    [4, 10],
    [12, 10],
  ])
    for (const gray of [255, 204, 102, 0]) {
      const { at } = await draw(name, [120, 72], () => gray, { angle: 0, lineSpacing, amplitude });
      let light = 0;
      let wrong = 0;
      for (let y = 0; y < 60; y++)
        for (let x = 0; x < 96; x++) {
          light += at(x, y) / 255;
          if (
            !near(at(x, y), at(x + 2 * lineSpacing, y)) ||
            !near(at(x, y), at(x, y + lineSpacing))
          )
            wrong++;
        }
      const ink = 1 - light / (96 * 60);
      const wanted = 0.8 * (1 - gray / 255);
      const setting = `spacing ${lineSpacing}, amplitude ${amplitude}, gray ${gray}`;
      check(near(ink, wanted, 0.04), name, `${ink.toFixed(2)} ink, not ${wanted}, at ${setting}`);
      check(wrong === 0, name, `${wrong} pixels do not repeat at ${setting}`);
    }

  // Gray 100 lies on the third of six sheets. Paper grain stays within 16.
  name = "Layered Paper";
  const paper = { low: [0, 0, 0], high: [200, 200, 200], shadow: 0 };
  for (const [label, outside] of [
    ["flat", 100],
    ["cut out", CLEAR],
  ] as const) {
    const sheet = (x: number, y: number) => (x >= 20 && y >= 16 ? 100 : outside);
    out = await draw(name, [64, 48], sheet, paper);
    const wrong = count(44, (i) => !near(out.at(20 + i, 30), 80, 16));
    check(wrong === 0, name, `${label}: ${wrong} pixels on another sheet`);
  }

  name = "Channel separation";
  out = await draw(name, [40, 24], (x, y) => (x === 20 && y === 12 ? 255 : 0), { gOpacity: 0.5 });
  check(
    out.at(10, 12, 0) === 255 && near(out.at(20, 7, 1), 128) && out.at(12, 8, 2) === 255,
    name,
    "a dot did not split by the offsets",
  );

  // Moving a flat colour changes nothing, up to the edge of what is opaque.
  name = "Flow field";
  out = await draw(name, [48, 40], (x, y) => (x > 14 && y > 10 ? GOLD : CLEAR));
  check(
    count(48 * 40, (i) => {
      const x = i % 48;
      const y = Math.floor(i / 48);
      // The canvas keeps few levels of colour where it is almost transparent.
      return out.at(x, y, 3) > 40 && !isGold(out, x, y, 5);
    }) === 0,
    name,
    "edges darkened",
  );

  // Decoded as it was encoded, a colour comes back. As Rec. 709, pure red
  // gives 0.299 + 1.5748 / 2 of red, 0.299 - 0.468124 / 2 + 0.187324 * 0.168736 of green.
  name = "Metadata Mismatch Decode";
  const plain = {
    gammaAssumption: 1,
    rangeAssumption: "FULL",
    chromaPlacement: "CENTER",
    recoveryMix: 0,
  };
  const red = () => [200, 0, 0, 255];
  out = await draw(name, [5, 3], red, { ...plain, matrixAssumption: "REC601" });
  check(near(out.at(2, 1), 200) && near(out.at(2, 1, 1), 0), name, "Rec. 601 did not round trip");
  out = await draw(name, [5, 3], red, { ...plain, matrixAssumption: "REC709" });
  check(
    near(out.at(2, 1), 217.3) && near(out.at(2, 1, 1), 19.3) && near(out.at(2, 1, 2), 0),
    name,
    `Rec. 709 gave ${[0, 1, 2].map((c) => out.at(2, 1, c)).join()}`,
  );

  return errors.length ? { ok: false, reason: errors.join(", ") } : { ok: true };
}
