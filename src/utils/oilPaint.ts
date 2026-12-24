import type { Sample } from "./brushes";

/**
 * A flat brush with a row of hairs, each a pixel or less apart. Every hair lays paint of
 * its own color and thickness, gives it up as it goes, and takes up what is wet below it.
 * Light from the top left then falls on the thickness, which is what makes it look like paint.
 */

type Rgb = [number, number, number];
type Oil = {
  /** Opaque and flat like gouache, without ridges that shine. */
  matte?: boolean;
  color: Rgb;
  /** Paint on the brush and how readily it mixes, both from 0 to 1. */
  load: number;
  mix: number;
  random: () => number;
  /** The roughness of the canvas from 0 to 1. */
  grainAt: (x: number, y: number) => number;
};

/** How much more a pigment absorbs than it scatters, for each brightness. */
const ABSORBS = Float32Array.from({ length: 256 }, (_, value) => {
  const back = Math.min(0.98, Math.max(0.03, (value / 255) ** 2.2));
  return (1 - back) ** 2 / (2 * back);
});
const LIGHTS = 2048;
const TO_BRIGHTNESS = Float32Array.from(
  { length: LIGHTS + 1 },
  (_, index) => (index / LIGHTS) ** (1 / 2.2) * 255,
);
const brightnessOf = (ratio: number) => {
  const back = 1 + ratio - Math.sqrt(ratio * ratio + 2 * ratio);
  return TO_BRIGHTNESS[Math.min(LIGHTS, Math.max(0, Math.round(back * LIGHTS)))];
};

/** Mixes two colors as paint does, not as light: blue and yellow give a green. */
export const mixPaint = (one: Rgb, other: Rgb, share: number): Rgb =>
  one.map((value, index) => {
    if (share <= 0) return value;
    const [a, b] = [ABSORBS[Math.round(value)], ABSORBS[Math.round(other[index])]];
    return brightnessOf(a * (1 - share) + b * share);
  }) as Rgb;

const smooth = (from: number, to: number, value: number) => {
  const share = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return share * share * (3 - 2 * share);
};

const NOISE = 64;
/** Smooth noise from 0 to 1 over the width of the brush and along the stroke. */
export const makeNoise = (random: () => number) => {
  const values = Float32Array.from({ length: NOISE * NOISE }, random);
  return (across: number, along: number) => {
    const [column, row] = [Math.floor(across), Math.floor(along)];
    const right = across - column;
    const down = along - row;
    const x = right * right * (3 - 2 * right);
    const y = down * down * (3 - 2 * down);
    const at = (c: number, r: number) => values[(r & (NOISE - 1)) * NOISE + (c & (NOISE - 1))];
    const top = at(column, row) * (1 - x) + at(column + 1, row) * x;
    const bottom = at(column, row + 1) * (1 - x) + at(column + 1, row + 1) * x;
    return top * (1 - y) + bottom * y;
  };
};

const TURN = Math.PI * 2;
/** The least turn to an axis. A brush pushed back keeps its hairs where they are. */
const turnTo = (from: number, to: number) => {
  const turn = (((to - from) % Math.PI) + Math.PI * 1.5) % Math.PI;
  return turn - Math.PI / 2;
};

/** A press without a move still smears a little. */
const dab = ({ x, y, pressure }: Sample, radius: number, angle: number): Sample[] =>
  [-0.35, 0.35].map((share) => ({
    x: x + Math.cos(angle) * share * radius,
    y: y + Math.sin(angle) * share * radius,
    pressure,
    angle,
  }));

/** A piece of the picture and where it belongs. */
export type PaintPart = { image: ImageData; left: number; top: number };

/** The pixels to paint on, which can begin outside the picture where a layer was moved. */
export type Bounds = { left: number; top: number; columns: number; rows: number };
/** The same values on other pixels. What is new is empty, and what is outside goes. */
export const carryOver = <T extends Float32Array | Uint8ClampedArray>(
  from: T,
  old: Bounds,
  to: T,
  next: Bounds,
  each = 1,
): T => {
  const left = Math.max(old.left, next.left);
  const right = Math.min(old.left + old.columns, next.left + next.columns);
  const top = Math.max(old.top, next.top);
  const bottom = Math.min(old.top + old.rows, next.top + next.rows);
  if (right <= left) return to;
  for (let row = top; row < bottom; row += 1) {
    const start = ((row - old.top) * old.columns + left - old.left) * each;
    to.set(
      from.subarray(start, start + (right - left) * each),
      ((row - next.top) * next.columns + left - next.left) * each,
    );
  }
  return to;
};
/** What lies there already. */
export type Under = { data: Uint8ClampedArray; bounds: Bounds };

/** Which way a stroke sets off. Unknown until it has gone a little. */
const setsOff = (samples: Sample[], radius: number) => {
  const [first] = samples;
  const ahead = samples.find(({ x, y }) => Math.hypot(x - first.x, y - first.y) > radius * 0.5);
  return ahead ? Math.atan2(ahead.y - first.y, ahead.x - first.x) : null;
};

/** A brush that is set down. Give it the places it goes to, then take the picture. */
const setDown = (
  radius: number,
  bounds: Bounds,
  { color, load, mix, random, grainAt, matte = false }: Oil,
  under: Under | null,
) => {
  let { left, top, columns, rows } = bounds;
  /** Color and cover, before the light. */
  let data = new Uint8ClampedArray(columns * rows * 4);
  let thickness = new Float32Array(columns * rows);
  /** What was painted since the last picture. */
  const fresh = { left: columns, top: rows, right: -1, bottom: -1 };

  const count = Math.max(5, Math.ceil(radius * 2 * 1.35));
  // As wide as a few pixels at least, or the light would find only noise.
  const hairs = Math.min(count / 2.2, 46);
  const noise = makeNoise(random);
  const shape = new Float32Array(count);
  const edge = new Float32Array(count);
  const delay = new Float32Array(count);
  const tone = new Float32Array(count);
  const paint = new Float32Array(count);
  const thirst = new Float32Array(count);
  const waste = new Float32Array(count);
  const mixed = [new Float32Array(count), new Float32Array(count), new Float32Array(count)];
  const own = color.map((value) => ABSORBS[value]);
  for (let hair = 0; hair < count; hair += 1) {
    const u = (hair / (count - 1)) * 2 - 1;
    const clump = noise((u + 1) * 3, 3.5);
    // Uneven at the sides, with a ridge where paint is pushed out.
    edge[hair] = Math.abs(u) < 0.9 + 0.1 * noise((u + 1) * hairs * 0.6, 9.5) ? 1 : 0;
    shape[hair] = 0.35 * smooth(0.6, 0.88, Math.abs(u));
    const rough = noise((u + 1) * hairs * 0.35, 20.5) ** 2;
    // The middle of the brush is ahead of its sides, and no two hairs are as long.
    delay[hair] = matte
      ? radius * (0.75 * (1 - Math.sqrt(1 - 0.98 * u * u)) + 0.1 * rough)
      : radius * (0.38 * u * u + 0.3 * rough);
    tone[hair] = matte
      ? 0.95 + 0.1 * noise((u + 1) * 3, 30.5) + 0.05 * noise((u + 1) * hairs * 0.5, 33.5)
      : 0.93 + 0.14 * noise((u + 1) * 5, 30.5);
    paint[hair] = 0.7 + 0.3 * clump;
    // Some take up far more than others, which leaves streaks of both colors.
    thirst[hair] = 0.15 + 2.6 * noise((u + 1) * 7, 50.5) ** 2.5;
    waste[hair] = 0.7 + 0.6 * noise((u + 1) * 4, 40.5);
    for (let part = 0; part < 3; part += 1) mixed[part][hair] = own[part];
  }

  // With the most paint it hardly runs dry, and with the least after a few widths.
  const lasts = radius * (7 + 110 * load * load);
  const body = 0.55 + 0.6 * load;
  let gone = 0;
  let angle = 0;
  /** Of the whole stroke. Endless while it is in hand. */
  let length = Number.POSITIVE_INFINITY;
  let from: Sample | null = null;

  const lay = (x: number, y: number, pressure: number, moved: number) => {
    const half = radius * (0.5 + 0.5 * pressure);
    const [alongX, alongY] = [Math.cos(angle), Math.sin(angle)];
    const picksUp = under && mix > 0 ? 1 - Math.exp((-moved * mix * 1.5) / radius) : 0;
    const renews = 1 - Math.exp((-moved * load * 0.28) / radius);
    const spent = (moved * pressure) / lasts;
    const spreads = Math.min(0.24, (moved * mix * 0.5) / radius);
    for (let hair = 0; hair < count; hair += 1) {
      const u = (hair / (count - 1)) * 2 - 1;
      const since = gone - delay[hair];
      const rest = length - gone - delay[hair] * 0.8;
      if (since < 0 || rest < 0) continue;
      const placeX = x - alongY * u * half;
      const placeY = y + alongX * u * half;
      const column = Math.round(placeX);
      const row = Math.round(placeY);
      if (column < left || row < top || column >= left + columns || row >= top + rows) continue;
      if (picksUp && under) {
        const [inX, inY] = [column - under.bounds.left, row - under.bounds.top];
        const at = (inY * under.bounds.columns + inX) * 4;
        // The layer can have grown since it was read, by places where nothing is.
        const isIn = inX >= 0 && inX < under.bounds.columns && inY >= 0;
        const wet = isIn ? (under.data[at + 3] ?? 0) / 255 : 0;
        for (let part = 0; part < 3; part += 1) {
          const now = mixed[part];
          if (wet > 0.02)
            now[hair] +=
              (ABSORBS[under.data[at + part]] - now[hair]) * picksUp * thirst[hair] * wet;
          now[hair] += (own[part] - now[hair]) * renews;
          // Hairs that touch share what they hold.
          if (hair > 0) {
            const flow = (now[hair - 1] - now[hair]) * spreads;
            now[hair] += flow;
            now[hair - 1] -= flow;
          }
        }
        paint[hair] = Math.min(1, paint[hair] + picksUp * wet * 0.03);
      }
      paint[hair] = Math.max(0, paint[hair] - spent * waste[hair]);

      const fine = noise((u + 1) * hairs, gone / (radius * 2.6));
      const broad = noise((u + 1) * hairs * 0.28, 11 + gone / (radius * 3.4));
      const left01 = paint[hair];
      // Dry hairs only touch what stands out of the canvas.
      const dry = 1 - smooth(0.05, 0.62, left01);
      const touches =
        1 - dry * (0.75 * fine + 0.4 * broad + 0.75 * grainAt(column / 1.4, row / 1.4));
      const cover =
        edge[hair] *
        smooth(0.12, 0.42, touches) *
        smooth(0, 2.5, since + 0.5) *
        (left01 > 0 ? 1 : 0);
      if (cover <= 0.01) continue;
      const [inX, inY] = [column - left, row - top];
      fresh.left = Math.min(fresh.left, inX);
      fresh.right = Math.max(fresh.right, inX);
      fresh.top = Math.min(fresh.top, inY);
      fresh.bottom = Math.max(fresh.bottom, inY);
      const at = inY * columns + inX;
      const to = at * 4;
      const before = data[to + 3] / 255;
      const share = before === 0 ? 1 : cover;
      const light = tone[hair];
      for (let part = 0; part < 3; part += 1)
        data[to + part] += (brightnessOf(mixed[part][hair]) * light - data[to + part]) * share;
      data[to + 3] = Math.max(data[to + 3], cover * 255);
      // It piles up where the brush was set down and where it was lifted.
      const piled = 0.35 * Math.exp((-since * 5) / radius) + 0.45 * Math.exp((-rest * 6) / radius);
      const thick =
        (0.35 + 0.42 * fine + 0.4 * broad + shape[hair] + piled) * (0.35 + 0.65 * left01) * body;
      thickness[at] += (thick - thickness[at]) * share;
    }
  };

  const go = (next: Sample) => {
    if (!from) {
      from = next;
      lay(next.x, next.y, next.pressure, 0);
      return;
    }
    const { x, y, pressure } = from;
    const [acrossX, acrossY] = [next.x - x, next.y - y];
    const moved = Math.hypot(acrossX, acrossY);
    if (moved === 0) return;
    const turn =
      turnTo(angle, Math.atan2(acrossY, acrossX)) * (1 - Math.exp((-moved * 1.6) / radius));
    // The outer hairs go further than the middle, and may leave no holes.
    const steps = Math.max(1, Math.ceil((moved + Math.abs(turn) * radius) / 0.8));
    const started = angle;
    for (let step = 1; step <= steps; step += 1) {
      const share = step / steps;
      angle = started + turn * share;
      gone += moved / steps;
      lay(
        x + acrossX * share,
        y + acrossY * share,
        pressure + (next.pressure - pressure) * share,
        moved / steps,
      );
    }
    from = next;
  };

  const depth = Math.min(1.7, 0.75 + radius / 45) * (matte ? 0.16 : 1);
  /** The part that has changed, in the light, and where it belongs. */
  const picture = () => {
    // Light and outline look at the pixels around.
    const [startX, startY] = [Math.max(0, fresh.left - 1), Math.max(0, fresh.top - 1)];
    const endX = Math.min(columns, fresh.right + 2);
    const endY = Math.min(rows, fresh.bottom + 2);
    Object.assign(fresh, { left: columns, top: rows, right: -1, bottom: -1 });
    if (endX <= startX || endY <= startY) return null;
    const image = new ImageData(endX - startX, endY - startY);
    for (let row = startY; row < endY; row += 1)
      for (let column = startX; column < endX; column += 1) {
        const at = row * columns + column;
        const cover = data[at * 4 + 3];
        if (cover === 0) continue;
        const leftOf = column > 0 ? at - 1 : at;
        const rightOf = column < columns - 1 ? at + 1 : at;
        const above = row > 0 ? at - columns : at;
        const below = row < rows - 1 ? at + columns : at;
        // Thickness is in shares of what the brush can lay.
        const slope =
          (thickness[rightOf] - thickness[leftOf]) * 0.6 + (thickness[below] - thickness[above]);
        const lit = Math.max(-0.42, Math.min(0.5, slope * depth * 0.55));
        const shine = matte ? 0 : Math.max(0, lit - 0.14) * 190;
        const to = ((row - startY) * image.width + column - startX) * 4;
        for (let part = 0; part < 3; part += 1)
          image.data[to + part] = data[at * 4 + part] * (1 + lit * 0.62) + shine;
        // Hairs lie on whole pixels. This takes the steps off the outline.
        const around =
          data[leftOf * 4 + 3] + data[rightOf * 4 + 3] + data[above * 4 + 3] + data[below * 4 + 3];
        image.data[to + 3] = around < 1020 ? (cover * 2 + around) / 6 : cover;
      }
    return { image, left: left + startX, top: top + startY };
  };

  return {
    paint: (samples: Sample[]) => samples.forEach(go),
    /** Goes on with other pixels. Take the picture first. */
    moveTo: (next: Bounds) => {
      const old = { left, top, columns, rows };
      const size = next.columns * next.rows;
      data = carryOver(data, old, new Uint8ClampedArray(size * 4), next, 4);
      thickness = carryOver(thickness, old, new Float32Array(size), next);
      ({ left, top, columns, rows } = next);
      Object.assign(fresh, { left: columns, top: rows, right: -1, bottom: -1 });
    },
    /** Before the first place, if the whole stroke is known. */
    aim: (to: number, whole = Number.POSITIVE_INFINITY) => {
      angle = to;
      length = whole;
    },
    picture,
  };
};

/** A whole stroke. Null when nothing of it can be seen. */
export const oilStroke = (
  path: Sample[],
  radius: number,
  region: Bounds,
  oil: Oil,
  under: Under | null,
) => {
  const samples = path.length === 1 ? dab(path[0], radius, oil.random() * TURN) : path;
  const reach = radius + 3;
  const [endX, endY] = [region.left + region.columns, region.top + region.rows];
  let [left, top, right, bottom] = [endX, endY, region.left, region.top];
  let length = 0;
  samples.forEach(({ x, y }, index) => {
    left = Math.min(left, x - reach);
    right = Math.max(right, x + reach);
    top = Math.min(top, y - reach);
    bottom = Math.max(bottom, y + reach);
    if (index > 0) length += Math.hypot(x - samples[index - 1].x, y - samples[index - 1].y);
  });
  left = Math.floor(Math.max(region.left, left));
  top = Math.floor(Math.max(region.top, top));
  const columns = Math.ceil(Math.min(endX, right)) - left;
  const rows = Math.ceil(Math.min(endY, bottom)) - top;
  if (columns < 1 || rows < 1) return null;
  const brush = setDown(radius, { left, top, columns, rows }, oil, under);
  const [first] = samples;
  const last = samples[samples.length - 1];
  brush.aim(setsOff(samples, radius) ?? Math.atan2(last.y - first.y, last.x - first.x), length);
  brush.paint(samples);
  return brush.picture();
};

/**
 * A stroke that is still being drawn. Each call goes on from the last, as painting a long
 * one again with every move would hold up the hand. Null until it is clear where it goes.
 */
export const oilInHand = (
  samples: Sample[],
  radius: number,
  region: Bounds,
  oil: Oil,
  under: Under | null,
) => {
  const angle = samples.length > 0 ? setsOff(samples, radius) : null;
  if (angle === null) return null;
  const brush = setDown(radius, region, oil, under);
  brush.aim(angle);
  let done = 0;
  return (all: Sample[], next?: Bounds) => {
    if (next) brush.moveTo(next);
    brush.paint(all.slice(done));
    done = all.length;
    return brush.picture();
  };
};
