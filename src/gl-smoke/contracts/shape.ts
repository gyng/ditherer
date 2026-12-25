import { filterIndex } from "@gyng/ditherer-filters";
import { canvasPixels, runtimeOptions } from "../fixtures";
import type { FilterLike } from "../types";

type Result = { ok: true } | { ok: false; reason: string };

const WIDTH = 160;
const HEIGHT = 120;

const drawing = (paint: (context: CanvasRenderingContext2D) => void) => {
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("No 2d context");
  paint(context);
  return canvas;
};

const render = (name: string, input: HTMLCanvasElement, options: Record<string, unknown> = {}) => {
  const filter = filterIndex[name] as FilterLike;
  const pixels = canvasPixels(
    filter.func(input, {
      ...filter.defaults,
      ...runtimeOptions(),
      ...options,
    }) as HTMLCanvasElement,
  );
  if (!pixels) throw new Error(`${name} could not be read back`);
  return pixels;
};

const at = (pixels: Uint8ClampedArray, x: number, y: number) =>
  Array.from(pixels.subarray((y * WIDTH + x) * 4, (y * WIDTH + x) * 4 + 3));

/** A disk is nearer than what is around it and faces outward, also when it is the darker one. */
export const runGuessedShape = (): Result => {
  for (const [disk, around] of [
    ["#222", "#ddd"],
    ["#ddd", "#222"],
  ]) {
    const input = drawing((context) => {
      context.fillStyle = around;
      context.fillRect(0, 0, WIDTH, HEIGHT);
      context.fillStyle = disk;
      context.arc(80, 60, 30, 0, 7);
      context.fill();
    });
    const depth = render("Depth Map", input, { detail: 0 });
    const near = at(depth, 80, 60)[0];
    const far = Math.max(at(depth, 15, 60)[0], at(depth, 145, 60)[0], at(depth, 80, 8)[0]);
    if (near < far + 40) return { ok: false, reason: `${disk} disk: ${near} is not above ${far}` };

    const normals = render("Normal Map", input, { detail: 0, strength: 3 });
    const [left, right] = [at(normals, 58, 60)[0], at(normals, 102, 60)[0]];
    const [top, bottom] = [at(normals, 80, 38)[1], at(normals, 80, 82)[1]];
    if (left > 120 || right < 135 || top < 135 || bottom > 120)
      return { ok: false, reason: `${disk} disk faces ${[left, right, top, bottom].join()}` };

    const lit = (lightX: number) =>
      render("Relight", input, { lightX, lightY: 0.5, second: false, ambient: 0.1, detail: 0 });
    const [fromLeft, fromRight] = [lit(0), lit(1)];
    if (at(fromLeft, 62, 60)[0] <= at(fromRight, 62, 60)[0])
      return { ok: false, reason: `${disk} disk is not lit from the side of the lamp` };
  }
  return { ok: true };
};

/** The dots go along with a picture that moves, and a frame drawn twice stays the same. */
export const runStableDither = (): Result => {
  const scene = (moved: number) =>
    drawing((context) => {
      for (let x = 0; x < WIDTH; x += 1) {
        for (let y = 0; y < HEIGHT; y += 1) {
          const u = x + moved;
          const light =
            128 + 50 * Math.sin(u / 9) * Math.cos(y / 11) + 30 * Math.sin(u / 23 + y / 5);
          context.fillStyle = `rgb(${light} ${light} ${light})`;
          context.fillRect(x, y, 1, 1);
        }
      }
    });
  const options = { _isAnimating: true, _hasVideoInput: true, _chainIndex: 5 };
  let before: Uint8ClampedArray | null = null;
  let last: Uint8ClampedArray | null = null;
  let flipped = 0;
  let looked = 0;
  for (let frame = 0; frame < 5; frame += 1) {
    const input = scene(frame * 3);
    const settings = { ...options, _frameIndex: 100 + frame, _prevInput: before };
    const now = render("Stable Dither", input, settings);
    if (last) {
      for (let y = 24; y < HEIGHT - 24; y += 1) {
        for (let x = 24; x < WIDTH - 24; x += 1) {
          looked += 1;
          if (at(now, x, y)[0] !== at(last, x + 3, y)[0]) flipped += 1;
        }
      }
    }
    const again = render("Stable Dither", input, settings);
    if (again.some((value, i) => value !== now[i]))
      return { ok: false, reason: `frame ${frame} is another picture when drawn again` };
    before = canvasPixels(input);
    last = now;
  }
  // Another picture in its place must not keep dots of this one.
  const other = drawing((context) => {
    context.fillStyle = "#282828";
    context.fillRect(0, 0, WIDTH, HEIGHT);
  });
  const alone = render("Stable Dither", other, { ...options, _frameIndex: 0, _chainIndex: 6 });
  for (const _isAnimating of [true, false]) {
    const next = { ...options, _isAnimating, _frameIndex: 105, _prevInput: before };
    const after = render("Stable Dither", other, next);
    const left = after.filter((value, i) => value !== alone[i]).length / after.length;
    if (left > 0.02) return { ok: false, reason: `${left} of the picture before is left` };
  }
  const share = flipped / looked;
  return share < 0.03
    ? { ok: true }
    : { ok: false, reason: `${(share * 100).toFixed(1)}% of the dots do not go along` };
};
