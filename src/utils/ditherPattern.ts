/** Rows of order values: the lower, the sooner a pixel is colored as the shade gets darker. */
const DOTS = [12, 5, 6, 13, 4, 0, 1, 7, 11, 3, 2, 8, 15, 10, 9, 14];
const STEPS = [0, 2, 1, 3];

/** Ordered dithering by Bayer, for eight by eight pixels. */
const bayer = (x: number, y: number) => {
  let value = 0;
  for (let bit = 0; bit < 3; bit++) {
    const across = (x >> bit) & 1;
    const down = (y >> bit) & 1;
    value = value * 4 + ((across ^ down) * 2 + down);
  }
  return value / 64;
};

export const PATTERNS = {
  bayer: { label: "Bayer", order: bayer },
  dots: { label: "Dots", order: (x: number, y: number) => DOTS[(y % 4) * 4 + (x % 4)] / 16 },
  lines: {
    label: "Lines",
    order: (x: number, y: number) => (STEPS[y % 4] * 4 + STEPS[x % 4]) / 16,
  },
  diagonal: {
    label: "Diagonal",
    order: (x: number, y: number) => (STEPS[(x + y) % 4] * 4 + STEPS[x % 4]) / 16,
  },
};
export type Pattern = keyof typeof PATTERNS;
export type Dither = { pattern: Pattern; amount: number };

const SIDE = 8;
const TILES = Array.from(
  { length: SIDE * SIDE },
  (_, index) => [index % SIDE, index >> 3] as const,
);

/** Whether the pattern colors a pixel. All are at 1, and none at 0. */
export const isColored = ({ pattern, amount }: Dither, x: number, y: number) =>
  PATTERNS[pattern].order(x, y) < amount;

export const ditherOf = (value: unknown): Dither | null => {
  if (typeof value !== "object" || value === null) return null;
  const { pattern, amount } = value as Record<string, unknown>;
  if (typeof pattern !== "string" || !Object.keys(PATTERNS).includes(pattern)) return null;
  if (typeof amount !== "number" || !Number.isFinite(amount)) return null;
  return { pattern: pattern as Pattern, amount: Math.min(1, Math.max(0, amount)) };
};

/**
 * A fill for whole pixels, each `wide` by `high`. It starts at the corner of the layer, so that
 * strokes beside each other go on in the same pattern.
 */
export const ditherFill = (
  ctx: CanvasRenderingContext2D,
  color: string,
  dither: Dither,
  wide: number,
  high: number,
) => {
  const tile = document.createElement("canvas");
  tile.width = SIDE;
  tile.height = SIDE;
  const tileCtx = tile.getContext("2d");
  if (!tileCtx) return color;
  tileCtx.fillStyle = color;
  for (const [x, y] of TILES) if (isColored(dither, x, y)) tileCtx.fillRect(x, y, 1, 1);
  const fill = ctx.createPattern(tile, "repeat");
  if (!fill) return color;
  if (wide !== 1 || high !== 1) fill.setTransform(new DOMMatrix([wide, 0, 0, high, 0, 0]));
  return fill;
};
