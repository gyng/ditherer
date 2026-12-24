import type { Stroke } from "./layers";
import { oilInHand, oilStroke } from "./oilPaint";

type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Shapes of the brush. Each must give the same stroke every time it is painted. */
export const TIPS = {
  round: { label: "Round" },
  soft: { label: "Soft" },
  square: { label: "Square" },
  nib: { label: "Nib" },
  ink: { label: "Ink" },
  spray: { label: "Spray" },
  chalk: { label: "Chalk" },
  oil: { label: "Oil" },
} as const;
export type Tip = keyof typeof TIPS;
export const isTip = (value: unknown): value is Tip =>
  typeof value === "string" && Object.keys(TIPS).includes(value);

/** Numbers that look random and are the same for the same seed. */
export const seeded = (seed: number) => {
  let state = seed | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
};

export type Sample = { x: number; y: number; pressure: number; angle: number };

const pressureAt = (pressure: number[] | undefined, index: number) => pressure?.[index] ?? 1;

/** Evenly spaced places along the smooth curve through the points, in pixels. */
export const samplesOf = (
  points: number[],
  pressure: number[] | undefined,
  width: number,
  height: number,
  spacing: number,
  /** Leaves out the end, which changes when there is one more point. */
  open = false,
): Sample[] => {
  const count = points.length / 2;
  const at = (index: number) => ({
    x: points[index * 2] * width,
    y: points[index * 2 + 1] * height,
    pressure: pressureAt(pressure, index),
  });
  const first = at(0);
  if (open && count < 3) return [];
  if (count === 1) return [{ ...first, angle: 0 }];
  const samples: Sample[] = [];
  let from = first;
  let left = 0;
  const reach = (to: typeof from) => {
    const across = to.x - from.x;
    const down = to.y - from.y;
    const length = Math.hypot(across, down);
    if (length === 0) return;
    const angle = Math.atan2(down, across);
    for (; left <= length; left += spacing) {
      const share = left / length;
      samples.push({
        x: from.x + across * share,
        y: from.y + down * share,
        pressure: from.pressure + (to.pressure - from.pressure) * share,
        angle,
      });
    }
    left -= length;
    from = to;
  };
  // Curves through the middles, so that a fast stroke has no corners.
  let start = first;
  for (let index = 1; index < count - 1; index += 1) {
    const control = at(index);
    const next = at(index + 1);
    const end = {
      x: (control.x + next.x) / 2,
      y: (control.y + next.y) / 2,
      pressure: (control.pressure + next.pressure) / 2,
    };
    const length =
      Math.hypot(control.x - start.x, control.y - start.y) +
      Math.hypot(end.x - control.x, end.y - control.y);
    const steps = Math.min(24, Math.max(1, Math.ceil(length / 4)));
    for (let step = 1; step <= steps; step += 1) {
      const t = step / steps;
      const [a, b, c] = [(1 - t) ** 2, 2 * t * (1 - t), t * t];
      reach({
        x: a * start.x + b * control.x + c * end.x,
        y: a * start.y + b * control.y + c * end.y,
        pressure: a * start.pressure + b * control.pressure + c * end.pressure,
      });
    }
    start = end;
  }
  if (open) return samples;
  reach(at(count - 1));
  return samples.length > 0 ? samples : [{ ...first, angle: 0 }];
};

const GRAIN = 128;
let grain: Float32Array | null = null;
/** The roughness of the paper from 0 to 1, which repeats every 128 pixels. */
const grainAt = (x: number, y: number) => {
  if (!grain) {
    const random = seeded(7);
    const rough = Float32Array.from({ length: GRAIN * GRAIN }, random);
    const wrap = (value: number) => (value + GRAIN) % GRAIN;
    // Fibers rather than dust.
    grain = rough.map((value, index) => {
      const [column, row] = [index % GRAIN, Math.floor(index / GRAIN)];
      const near = (right: number, down: number) =>
        rough[wrap(row + down) * GRAIN + wrap(column + right)];
      return (value * 2 + near(1, 0) + near(-1, 0) + near(0, 1) + near(0, -1)) / 6;
    });
  }
  const column = ((Math.round(x) % GRAIN) + GRAIN) % GRAIN;
  const row = ((Math.round(y) % GRAIN) + GRAIN) % GRAIN;
  return grain[row * GRAIN + column];
};

type Rgb = [number, number, number];
const toRgb = (color: string): Rgb => {
  const value = Number.parseInt(color.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
};

const paintDots = (ctx: Context, samples: Sample[], radius: number) => {
  for (const { x, y, pressure } of samples) {
    ctx.beginPath();
    ctx.arc(x, y, Math.max(0.5, radius * pressure), 0, Math.PI * 2);
    ctx.fill();
  }
};

const paintSoft = (ctx: Context, samples: Sample[], radius: number) => {
  const reach = Math.max(1, radius);
  for (const { x, y, pressure } of samples) {
    const glow = ctx.createRadialGradient(x, y, 0, x, y, reach);
    glow.addColorStop(0, `rgb(0 0 0 / ${0.2 * pressure})`);
    glow.addColorStop(0.5, `rgb(0 0 0 / ${0.08 * pressure})`);
    glow.addColorStop(1, "rgb(0 0 0 / 0)");
    ctx.fillStyle = glow;
    ctx.fillRect(x - reach, y - reach, reach * 2, reach * 2);
  }
};

const paintSquares = (ctx: Context, samples: Sample[], radius: number) => {
  for (const { x, y, pressure } of samples) {
    const half = Math.max(0.5, radius * pressure);
    ctx.fillRect(x - half, y - half, half * 2, half * 2);
  }
};

const paintNib = (ctx: Context, samples: Sample[], radius: number) => {
  const across = radius * Math.SQRT1_2;
  ctx.lineWidth = Math.max(1, radius * 0.18);
  ctx.lineCap = "round";
  ctx.beginPath();
  for (const { x, y, pressure } of samples) {
    ctx.moveTo(x - across * pressure, y + across * pressure);
    ctx.lineTo(x + across * pressure, y - across * pressure);
  }
  ctx.stroke();
};

/** Thin where the hand was fast, and at both ends. */
const paintInk = (
  ctx: Context,
  { points, pressure }: Stroke,
  width: number,
  height: number,
  radius: number,
) => {
  const count = points.length / 2;
  let flow = 1;
  const thickness = Array.from({ length: count }, (_, index) => {
    const before = Math.max(0, index - 1) * 2;
    const speed =
      Math.hypot(
        (points[index * 2] - points[before]) * width,
        (points[index * 2 + 1] - points[before + 1]) * height,
      ) / Math.max(4, radius);
    // Ink does not change its width at once.
    flow += (1 / (1 + speed * 0.7) - flow) * 0.35;
    return pressureAt(pressure, index) * (0.25 + 0.75 * flow);
  });
  const samples = samplesOf(points, thickness, width, height, Math.max(0.5, radius * 0.12));
  const taper = Math.min(samples.length / 3, 14);
  paintDots(
    ctx,
    samples.map((sample, index) => {
      const end = Math.min(1, (Math.min(index, samples.length - 1 - index) + 2) / (taper + 1));
      return { ...sample, pressure: sample.pressure * (samples.length > 3 ? end : 1) };
    }),
    radius,
  );
};

const paintSpray = (
  ctx: Context,
  samples: Sample[],
  radius: number,
  random: () => number,
  density: number,
  dot: number,
) => {
  const each = Math.max(1, Math.round(radius * 1.2 * density));
  for (const { x, y, pressure } of samples)
    for (let index = 0; index < each * (samples.length === 1 ? 8 : 1); index += 1) {
      const far = radius * pressure * random() ** 0.7;
      const angle = random() * Math.PI * 2;
      const wide = dot * (0.5 + random());
      ctx.fillRect(x + Math.cos(angle) * far, y + Math.sin(angle) * far, wide, wide);
    }
};

/** Only the high places of the paper take chalk. */
const paintChalk = (
  ctx: Context,
  samples: Sample[],
  radius: number,
  random: () => number,
  density: number,
  dot: number,
) => {
  const taken = new Set<number>();
  const cells = Math.ceil(radius / dot);
  for (const { x, y, pressure } of samples) {
    const [column, row] = [Math.round(x / dot), Math.round(y / dot)];
    const push = 0.3 + 0.35 * density * pressure;
    for (let down = -cells; down <= cells; down += 1)
      for (let right = -cells; right <= cells; right += 1) {
        const far = Math.hypot(right, down) / Math.max(1, cells);
        if (far > 1) continue;
        const key = (row + down) * 100_003 + column + right;
        if (taken.has(key)) continue;
        const rough = grainAt(column + right, row + down);
        if (rough + random() * 0.08 > push + (1 - far) * 0.18) continue;
        taken.add(key);
        ctx.fillRect((column + right) * dot, (row + down) * dot, dot, dot);
      }
  }
};

type Under = ImageData | null;
type InHand = {
  stroke: Stroke;
  width: number;
  height: number;
  /** Once it is known to be in hand, as most strokes are painted whole. */
  goOn?: ReturnType<typeof oilInHand>;
  canvas?: HTMLCanvasElement;
};
/** Strokes that were painted last and may go on. The newest is last. */
const inHand: InHand[] = [];
/** One, and its reflections. */
const MOST_IN_HAND = 4;
const goesOn = (from: Stroke, to: Stroke) =>
  (["seed", "color", "size", "load", "mix"] as const).every((key) => from[key] === to[key]) &&
  from.points.length <= to.points.length &&
  from.points.every((value, index) => value === to.points[index]);

const putOn = (
  canvas: HTMLCanvasElement,
  painted: { image: ImageData; left: number; top: number },
) => canvas.getContext("2d")?.putImageData(painted.image, painted.left, painted.top);

let oilCanvas: HTMLCanvasElement | undefined;
const paintOil = (
  ctx: Context,
  stroke: Stroke,
  radius: number,
  readUnder: () => Under,
  width: number,
  height: number,
  /** It may still go on. */
  drawing: boolean,
) => {
  const { points, pressure, color, seed = 1, load = 0.6, mix = 0.4 } = stroke;
  const spacing = Math.max(1, radius * 0.06);
  const oil = () => ({ color: toRgb(color), load, mix, random: seeded(seed), grainAt });
  const under = () => (mix === 0 ? null : readUnder());
  const index = inHand.findIndex(
    (one) => one.width === width && one.height === height && goesOn(one.stroke, stroke),
  );
  const known = inHand[index];
  if (drawing && known && known.stroke.points.length < points.length) {
    known.stroke = stroke;
    const samples = samplesOf(points, pressure, width, height, spacing, true);
    known.goOn ??= oilInHand(samples, radius, width, height, oil(), under());
    if (known.goOn) {
      if (!known.canvas) {
        known.canvas = document.createElement("canvas");
        known.canvas.width = width;
        known.canvas.height = height;
      }
      const more = known.goOn(samples);
      if (more) putOn(known.canvas, more);
      ctx.drawImage(known.canvas, 0, 0);
      return;
    }
  } else {
    // It is finished, or another begins.
    if (known) inHand.splice(index, 1);
    else if (drawing) inHand.push({ stroke, width, height });
    if (inHand.length > MOST_IN_HAND) inHand.shift();
  }
  const samples = samplesOf(points, pressure, width, height, spacing);
  const painted = oilStroke(samples, radius, width, height, oil(), under());
  if (!painted) return;
  oilCanvas ??= document.createElement("canvas");
  oilCanvas.width = painted.image.width;
  oilCanvas.height = painted.image.height;
  putOn(oilCanvas, { ...painted, left: 0, top: 0 });
  ctx.drawImage(oilCanvas, painted.left, painted.top);
};

/** Paints the shape of a stroke, in black unless the tip has colors of its own. */
export const paintTip = (
  ctx: Context,
  stroke: Stroke,
  width: number,
  height: number,
  /** Reads what lies on the layer, for a tip that picks it up. */
  readUnder: () => Under,
  /** The stroke may still go on, and is not the one to keep. */
  drawing = false,
) => {
  const { tip = "round", points, pressure, size, seed = 1, density = 0.5 } = stroke;
  const radius = Math.max(0.5, (size * width) / 2);
  const along = (share: number, least = 0.5) =>
    samplesOf(points, pressure, width, height, Math.max(least, radius * share));
  // Dust keeps its size in the picture at any scale.
  const dot = Math.max(1, width / 900);
  ctx.fillStyle = ctx.strokeStyle = "#000";
  if (tip === "soft") paintSoft(ctx, along(0.2), radius);
  else if (tip === "square") paintSquares(ctx, along(0.1), radius);
  else if (tip === "nib") paintNib(ctx, along(0.08), radius);
  else if (tip === "ink") paintInk(ctx, stroke, width, height, radius);
  else if (tip === "spray") paintSpray(ctx, along(0.25, 1), radius, seeded(seed), density, dot);
  else if (tip === "chalk") paintChalk(ctx, along(0.3, 1), radius, seeded(seed), density, dot);
  else if (tip === "oil") paintOil(ctx, stroke, radius, readUnder, width, height, drawing);
  else paintDots(ctx, along(0.1), radius);
};

/** The squares of a pencil line from one to the next, without gaps. */
export const pixelsOf = (points: number[], columns: number, rows: number) => {
  const cells: [number, number][] = [];
  const add = (column: number, row: number) => {
    const last = cells[cells.length - 1];
    if (last && last[0] === column && last[1] === row) return;
    // A step around a corner is one too many, and makes a line look jagged.
    const before = cells[cells.length - 2];
    if (before && Math.abs(before[0] - column) === 1 && Math.abs(before[1] - row) === 1)
      cells.pop();
    cells.push([column, row]);
  };
  const cellOf = (index: number) =>
    [Math.floor(points[index] * columns), Math.floor(points[index + 1] * rows)] as const;
  let [column, row] = cellOf(0);
  add(column, row);
  for (let index = 2; index < points.length; index += 2) {
    const [toColumn, toRow] = cellOf(index);
    const across = Math.abs(toColumn - column);
    const down = -Math.abs(toRow - row);
    const stepX = Math.sign(toColumn - column);
    const stepY = Math.sign(toRow - row);
    let error = across + down;
    while (column !== toColumn || row !== toRow) {
      const twice = error * 2;
      if (twice >= down) {
        error += down;
        column += stepX;
      }
      if (twice <= across) {
        error += across;
        row += stepY;
      }
      add(column, row);
    }
  }
  return cells;
};

/** Where to begin a square of this many pixels, so that its middle is under the pointer. */
export const firstOf = (cell: number, across: number) => cell - Math.floor((across - 1) / 2);

/** Colors all that hangs together with a place and looks alike. */
export const flood = (
  { data, width, height }: ImageData,
  x: number,
  y: number,
  color: string,
  alike = 48,
) => {
  const column = Math.floor(x);
  const row = Math.floor(y);
  if (column < 0 || row < 0 || column >= width || row >= height) return false;
  const start = row * width + column;
  // What is clear has no color to compare.
  const channel = (at: number, part: number) =>
    part === 3 ? data[at * 4 + 3] : (data[at * 4 + part] * data[at * 4 + 3]) / 255;
  const wanted = [0, 1, 2, 3].map((part) => channel(start, part));
  const isAlike = (at: number) =>
    wanted.every((value, part) => Math.abs(channel(at, part) - value) <= alike);
  const seen = new Uint8Array(width * height);
  const waiting = [start];
  seen[start] = 1;
  const edge: number[] = [];
  while (waiting.length > 0) {
    const at = waiting.pop()!;
    const left = at % width;
    const next = [
      left > 0 ? at - 1 : -1,
      left < width - 1 ? at + 1 : -1,
      at - width,
      at + width < seen.length ? at + width : -1,
    ];
    for (const one of next) {
      if (one < 0 || seen[one]) continue;
      if (isAlike(one)) {
        seen[one] = 1;
        waiting.push(one);
      } else {
        seen[one] = 2;
        edge.push(one);
      }
    }
  }
  const [red, green, blue] = toRgb(color);
  for (let at = 0; at < seen.length; at += 1)
    if (seen[at] === 1) data.set([red, green, blue, 255], at * 4);
  // Under the half-clear edge of a line, or a pale seam would stay around it.
  for (const at of edge) {
    const cover = data[at * 4 + 3] / 255;
    if (cover >= 1 || wanted[3] > 0) continue;
    data.set(
      [red, green, blue].map((value, part) => data[at * 4 + part] * cover + value * (1 - cover)),
      at * 4,
    );
    data[at * 4 + 3] = 255;
  }
  return true;
};
