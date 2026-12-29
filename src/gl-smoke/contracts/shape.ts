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
    // To one side and back again.
    const step = frame < 3 ? 3 : -3;
    const input = scene(frame < 3 ? frame * 3 : 12 - frame * 3);
    const settings = { ...options, _frameIndex: 100 + frame, _prevInput: before };
    const now = render("Stable Dither", input, settings);
    if (last) {
      for (let y = 24; y < HEIGHT - 24; y += 1) {
        for (let x = 24; x < WIDTH - 24; x += 1) {
          looked += 1;
          if (at(now, x, y)[0] !== at(last, x + step, y)[0]) flipped += 1;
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
  // After a slow fade it has the same tones as without one.
  let faded: Uint8ClampedArray | null = null;
  let shown: Uint8ClampedArray | null = null;
  const plain = (tone: number) =>
    drawing((context) => {
      context.fillStyle = `rgb(${tone} ${tone} ${tone})`;
      context.fillRect(0, 0, WIDTH, HEIGHT);
    });
  for (let frame = 0; frame <= 45; frame += 1) {
    const input = plain(Math.min(128, frame * 5));
    const settings = { ...options, _chainIndex: 9, _frameIndex: 300 + frame, _prevInput: faded };
    shown = render("Stable Dither", input, settings);
    faded = canvasPixels(input);
  }
  const mean = (pixels: Uint8ClampedArray) =>
    pixels.reduce((sum, value, i) => sum + (i % 4 ? 0 : value), 0) / (WIDTH * HEIGHT);
  const motion = { ...options, _chainIndex: 14, opticalFlow: true, temporalNoise: 1 };
  const texture = scene(0);
  render("Stable Dither", texture, { ...motion, _frameIndex: 0 });
  const moved = scene(1.5);
  const next = { ...motion, _frameIndex: 1, _prevInput: canvasPixels(texture) };
  const flow = render("Stable Dither", moved, next);
  if (render("Stable Dither", moved, next).some((v, i) => v !== flow[i]))
    return { ok: false, reason: "Flow changed on a repeated frame" };
  const phases = [0, 1].map((_frameIndex) =>
    render("Stable Dither", plain(128), { ...motion, _chainIndex: 15, _frameIndex }),
  );
  if (
    !phases[0].some((v, i) => v !== phases[1][i]) ||
    phases.some((p) => Math.abs(mean(p) - 128) > 6)
  )
    return { ok: false, reason: "Temporal noise failed to cycle at constant tone" };
  const wantedTone = mean(
    render("Stable Dither", plain(128), { ...options, _chainIndex: 10, _isAnimating: false }),
  );
  if (!shown || Math.abs(mean(shown) - wantedTone) > 8)
    return { ok: false, reason: `after a fade it is ${shown && mean(shown)}, not ${wantedTone}` };
  // Noise is not motion, so on a still scene it must not set the pattern going.
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  let noisy: Uint8ClampedArray | null = null;
  let dots: Uint8ClampedArray | null = null;
  let turned = 0;
  for (let frame = 0; frame < 10; frame += 1) {
    const input = drawing((context) => {
      const image = context.createImageData(WIDTH, HEIGHT);
      for (let i = 0; i < image.data.length; i += 4) {
        const light = 60 + (((i / 4) % WIDTH) / WIDTH) * 130 + (random() - 0.5) * 20;
        image.data.set([light, light, light, 255], i);
      }
      context.putImageData(image, 0, 0);
    });
    const settings = { ...options, _chainIndex: 11, _frameIndex: 400 + frame, _prevInput: noisy };
    const now = render("Stable Dither", input, settings);
    const before = dots;
    if (before && frame > 4)
      turned += now.filter((value, i) => value !== before[i]).length / (WIDTH * HEIGHT * 3 * 5);
    dots = now;
    noisy = canvasPixels(input);
  }
  if (turned > 0.05) return { ok: false, reason: `noise turns ${turned} of the dots` };
  // Things that move apart for a while must not tear the pattern, which would change the tones.
  const crossing = (frame: number) =>
    drawing((context) => {
      for (let y = 0; y < HEIGHT; y += 1) {
        const moved = frame * [3, -2, 1, -4, 2][Math.floor(y / 24)];
        const bump = frame % 2 ? 6 : 0;
        for (let x = 0; x < WIDTH; x += 1) {
          const light = 150 + bump + 40 * Math.sin((x + moved) / 7) * Math.cos(y / 6);
          context.fillStyle = `rgb(${light} ${light} ${light})`;
          context.fillRect(x, y, 1, 1);
        }
      }
    });
  const tones = (pixels: Uint8ClampedArray) => {
    const sums = new Float32Array((WIDTH / 8) * (HEIGHT / 8));
    for (let y = 0; y < HEIGHT; y += 1)
      for (let x = 0; x < WIDTH; x += 1)
        sums[Math.floor(y / 8) * (WIDTH / 8) + Math.floor(x / 8)] += at(pixels, x, y)[1] / 64;
    return sums;
  };
  const linear = (value: number) =>
    value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  let torn = 0;
  let fresh = 0;
  let earlier: Uint8ClampedArray | null = null;
  for (let frame = 0; frame < 50; frame += 1) {
    const input = crossing(frame);
    const settings = {
      ...options,
      _linearize: true,
      _chainIndex: 7,
      _frameIndex: 200 + frame,
      _prevInput: earlier,
    };
    const now = tones(render("Stable Dither", input, settings));
    earlier = canvasPixels(input);
    if (frame < 49 || !earlier) continue;
    const wanted = tones(earlier.map((value) => 255 * linear(value / 255)));
    const still = {
      ...options,
      _linearize: true,
      _chainIndex: 8,
      _isAnimating: false,
      _frameIndex: 0,
    };
    const anew = tones(render("Stable Dither", input, still));
    wanted.forEach((tone, i) => {
      torn += Math.abs(now[i] - tone) / wanted.length;
      fresh += Math.abs(anew[i] - tone) / wanted.length;
    });
  }
  if (torn > fresh * 2)
    return {
      ok: false,
      reason: `tones are off by ${torn.toFixed(1)}, and ${fresh.toFixed(1)} anew`,
    };
  const share = flipped / looked;
  return share < 0.03
    ? { ok: true }
    : { ok: false, reason: `${(share * 100).toFixed(1)}% of the dots do not go along` };
};
