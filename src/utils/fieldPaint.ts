import type { Sample } from "./brushes";
import { carryOver, makeNoise, type Bounds, type PaintPart } from "./oilPaint";

/**
 * Media that settle on the paper as one shape: watercolor, marker, chalk and charcoal.
 * What is kept is how far inside the stroke each pixel lies. All else follows from that and
 * from the paper, so crossing itself does not darken a stroke, as when paint is still wet.
 */
export type Medium = "watercolor" | "marker" | "chalk" | "charcoal";
type Field = {
  medium: Medium;
  color: [number, number, number];
  /** Pigment, water, and how much chalk comes off, from 0 to 1. */
  load: number;
  mix: number;
  density: number;
  random: () => number;
  /** The roughness of the paper from 0 to 1. */
  grainAt: (x: number, y: number) => number;
  /** How large its grain is, in pixels. */
  dot: number;
};

const smooth = (from: number, to: number, value: number) => {
  const share = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return share * share * (3 - 2 * share);
};

export const layField = (
  radius: number,
  bounds: Bounds,
  { medium, color, load, mix, density, random, grainAt, dot }: Field,
) => {
  let { left: startX, top: startY, columns: width, rows: height } = bounds;
  let inside = new Float32Array(width * height);
  const noise = makeNoise(random);
  const fresh = { left: width, top: height, right: -1, bottom: -1 };

  const lay = (sample: Sample) => {
    const { pressure } = sample;
    const [x, y] = [sample.x - startX, sample.y - startY];
    const reach = Math.max(0.7, radius * (0.35 + 0.65 * pressure));
    const left = Math.max(0, Math.floor(x - reach));
    const right = Math.min(width - 1, Math.ceil(x + reach));
    const top = Math.max(0, Math.floor(y - reach));
    const bottom = Math.min(height - 1, Math.ceil(y + reach));
    if (right < left || bottom < top) return;
    fresh.left = Math.min(fresh.left, left);
    fresh.right = Math.max(fresh.right, right);
    fresh.top = Math.min(fresh.top, top);
    fresh.bottom = Math.max(fresh.bottom, bottom);
    for (let row = top; row <= bottom; row += 1)
      for (let column = left; column <= right; column += 1) {
        const across = column + 0.5 - x;
        const down = row + 0.5 - y;
        const deep = 1 - Math.sqrt(across * across + down * down) / reach;
        const at = row * width + column;
        if (deep > inside[at]) inside[at] = deep;
      }
  };

  // A step from outside to inside takes about a pixel at least.
  const edge = Math.min(0.5, 1.4 / radius);
  /** How much pigment is on a pixel, and how much of it has pooled at the rim. */
  const wash = (deep: number, x: number, y: number): [number, number] => {
    const wide = radius * 0.55;
    const wobble =
      mix * (0.34 * noise(x / wide, y / wide) + 0.12 * noise(x / (wide / 3.7), y / (wide / 3.7)));
    const t = deep - wobble;
    const shape = smooth(0, edge, t);
    if (shape === 0) return [0, 0];
    const rim = Math.exp(-t / (0.05 + edge * 0.7));
    // Water pushes pigment about as it dries, and it settles in the hollows of the paper.
    const bloom = noise(x / (radius * 1.5) + 17, y / (radius * 1.5)) - 0.5;
    const drift = noise(x / (radius * 0.6), y / (radius * 0.6) + 31) - 0.5;
    const settled = grainAt(x / dot, y / dot) - 0.5;
    const body = 0.16 + 0.55 * load + (0.5 * bloom + 0.22 * drift) * (0.25 + 0.6 * mix);
    return [shape * Math.max(0.05, body + settled * 0.24 + rim * (0.2 + 0.25 * load)), rim];
  };
  /** Dry sticks only leave something on what stands out of the paper. */
  const rub = (deep: number, x: number, y: number, soft: number) => {
    const [column, row] = [x / dot, y / dot];
    const paper =
      0.45 * noise(column / 1.9, row / 1.9) +
      0.25 * noise(column / 4.6 + 9, row / 4.6) +
      0.3 * grainAt(column, row);
    const push = 0.2 + 0.42 * density + 0.16 * smooth(0, 0.5, deep);
    return (
      smooth(0, 0.16 + soft * 0.5, deep) * smooth(1 - push, 1 - push + 0.07 + soft, paper + 0.18)
    );
  };

  const picture = (): PaintPart | null => {
    const { left, top, right, bottom } = fresh;
    Object.assign(fresh, { left: width, top: height, right: -1, bottom: -1 });
    if (right < left || bottom < top) return null;
    const image = new ImageData(right - left + 1, bottom - top + 1);
    for (let row = top; row <= bottom; row += 1)
      for (let column = left; column <= right; column += 1) {
        const deep = inside[row * width + column];
        if (deep <= 0) continue;
        let cover = 0;
        let shade = 1;
        if (medium === "watercolor") {
          const [pigment, rim] = wash(deep, startX + column, startY + row);
          cover = pigment;
          shade = 1 - 0.22 * rim * load;
        } else if (medium === "marker") {
          // A little more ink where the tip stopped at the side.
          cover = smooth(0, edge, deep) * (0.72 + 0.14 * Math.exp(-deep / 0.05));
        } else if (medium === "chalk")
          cover = 0.94 * rub(deep, startX + column, startY + row, 0.06);
        else {
          // Dust fills the hollows a little, more so where it was pressed.
          const dust = 0.3 * density * smooth(0, 0.7, deep);
          cover = Math.min(0.96, dust + 0.8 * rub(deep, startX + column, startY + row, 0.34));
        }
        const at = ((row - top) * image.width + column - left) * 4;
        for (let part = 0; part < 3; part += 1) image.data[at + part] = color[part] * shade;
        image.data[at + 3] = Math.min(1, cover) * 255;
      }
    return { image, left: startX + left, top: startY + top };
  };
  return {
    paint: (samples: Sample[]) => samples.forEach(lay),
    /** Goes on with other pixels. Take the picture first. */
    moveTo: (next: Bounds) => {
      const old = { left: startX, top: startY, columns: width, rows: height };
      inside = carryOver(inside, old, new Float32Array(next.columns * next.rows), next);
      ({ left: startX, top: startY, columns: width, rows: height } = next);
      Object.assign(fresh, { left: width, top: height, right: -1, bottom: -1 });
    },
    picture,
  };
};
