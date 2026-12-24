/**
 * Glitter, stickers and frames. All of it moves in a loop of one second, so that an exported
 * animation of whole seconds has no seam.
 */
export const GLINTS = 10;
export const GLINTS_PER_SECOND = 10;
export const glintAt = (seconds: number) => Math.floor(seconds * GLINTS_PER_SECOND + 1e-6) % GLINTS;

export type Finish = "glitter" | "rainbow";
export type Shape = keyof typeof SHAPES;

type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Outlines from -1 to 1, and lines drawn inside them. */
export const SHAPES = {
  sparkle: { label: "Sparkle", path: "M0-1Q.12-.12 1 0 .12.12 0 1-.12.12-1 0-.12-.12 0-1Z" },
  star: {
    label: "Star",
    path: "M0-1 .28-.36.97-.3.45.15.6.83 0 .46-.6.83-.45.15-.97-.3-.28-.36Z",
  },
  heart: {
    label: "Heart",
    path: "M0 .9C-.5.5-1 .1-1-.35-1-.95-.25-1.05 0-.45.25-1.05 1-.95 1-.35 1 .1.5.5 0 .9Z",
  },
  flower: {
    label: "Flower",
    path: "M0-.3C-.6-1.2.6-1.2 0-.3 1-.9 1.3.2.3 0 1.2.7.4 1.2 0 .3-.4 1.2-1.2.7-.3 0-1.3.2-1-.9 0-.3Z",
    detail: "M-.16.02a.16.16 0 1 0 .32 0a.16.16 0 1 0-.32 0Z",
  },
  butterfly: {
    label: "Butterfly",
    path: "M0-.3C.2-.9 1-1 1-.5 1-.1.6.1.3.1.7.2.8.8.4.8.2.8.1.5 0 .2-.1.5-.2.8-.4.8-.8.8-.7.2-.3.1-.6.1-1-.1-1-.5-1-1-.2-.9 0-.3Z",
    detail: "M0-.4V.5",
  },
  bow: {
    label: "Bow",
    path: "M-.2-.2C-.5-.7-1-.7-1-.4V.3C-1 .6-.5.5-.2.15L-.5.8-.2.7 0 .25.2.7.5.8.2.15C.5.5 1 .6 1 .3V-.4C1-.7.5-.7.2-.2Z",
    detail: "M-.2-.2H.2V.17H-.2Z",
  },
  crown: {
    label: "Crown",
    path: "M-.8.65-1-.45-.48 0 0-.8.48 0 1-.45.8.65Z",
    detail: "M-.75.4H.75",
  },
  gem: {
    label: "Gem",
    path: "M-.55-.7H.55L1-.2 0 .9-1-.2Z",
    detail: "M-1-.2H1M-.35-.2 0 .9.35-.2 0-.7Z",
  },
} as const satisfies Record<string, { label: string; path: string; detail?: string }>;

/** The same for the same numbers, from 0 up to 1. */
const chance = (...seeds: number[]) => {
  let hash = 2166136261;
  for (const seed of seeds) {
    hash = Math.imul(hash ^ (seed | 0), 16777619);
    hash = Math.imul(hash ^ (hash >>> 13), 1274126177);
  }
  return ((hash ^ (hash >>> 16)) >>> 0) / 2 ** 32;
};

const CELLS = 48;
const tiles = new Map<string, HTMLCanvasElement>();
/** Flakes that catch the light in turn. */
const glitterTile = (color: string, finish: Finish, glint: number, flake: number) => {
  const key = [color, finish, glint, flake].join();
  const known = tiles.get(key);
  if (known) return known;
  const tile = document.createElement("canvas");
  tile.width = tile.height = CELLS * flake;
  const ctx = tile.getContext("2d");
  if (!ctx) return null;
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, tile.width, tile.height);
  for (let y = 0; y < CELLS; y += 1)
    for (let x = 0; x < CELLS; x += 1) {
      // Each flake has its own moment, and is bright for a part of the loop.
      const turn = (chance(x, y, 1) + glint / GLINTS) % 1;
      const light = chance(x, y, 2) < 0.4 ? Math.max(0, 1 - Math.abs(turn - 0.5) * 5) : 0;
      if (finish === "rainbow") {
        const hue = (((x + y) / CELLS + glint / GLINTS) % 1) * 360;
        ctx.fillStyle = `hsl(${hue} 95% ${50 + chance(x, y, 3) * 14 + light * 34}%)`;
      } else if (light > 0) ctx.fillStyle = `rgb(255 255 255 / ${light})`;
      else ctx.fillStyle = `rgb(0 0 0 / ${chance(x, y, 3) * 0.32})`;
      ctx.fillRect(x * flake, y * flake, flake, flake);
    }
  // Enough for a loop in several colors. A color being picked makes many more.
  if (tiles.size >= GLINTS * 8) tiles.delete(tiles.keys().next().value!);
  tiles.set(key, tile);
  return tile;
};

/** What to fill or outline with. Glitter lies still while it glints. */
export const paintOf = (
  ctx: Context,
  color: string,
  finish: Finish | undefined,
  glint: number,
  width: number,
) => {
  if (!finish) return color;
  const tile = glitterTile(color, finish, glint, Math.max(1, Math.round(width / 260)));
  return (tile && ctx.createPattern(tile, "repeat")) || color;
};

type Sticker = {
  shape: Shape;
  color: string;
  finish?: Finish | undefined;
  /** The middle, in pixels. */
  x: number;
  y: number;
  /** Across, in pixels. */
  size: number;
  turn?: number | undefined;
};

const twinkle = (ctx: Context, x: number, y: number, size: number) => {
  if (size < 0.5) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size, size);
  ctx.fillStyle = "#ffffff";
  ctx.fill(new Path2D(SHAPES.sparkle.path));
  ctx.restore();
};

export const drawSticker = (ctx: Context, sticker: Sticker, glint: number, width: number) => {
  const { shape, color, finish, x, y, size, turn = 0 } = sticker;
  const seed = Math.round(x * 31 + y * 17);
  const phase = (glint / GLINTS + chance(seed)) * Math.PI * 2;
  const outline: { path: string; detail?: string } = SHAPES[shape];
  // A sparkle comes and goes. The others sway a little.
  const half = (size / 2) * (shape === "sparkle" ? 0.72 + 0.28 * Math.sin(phase) : 1);
  const path = new Path2D(outline.path);
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(turn + (shape === "sparkle" ? 0 : Math.sin(phase) * 0.07));
  ctx.save();
  ctx.scale(half, half);
  ctx.lineJoin = "round";
  ctx.lineWidth = 0.26;
  ctx.strokeStyle = "#ffffff";
  ctx.stroke(path);
  ctx.clip(path);
  ctx.scale(1 / half, 1 / half);
  ctx.fillStyle = paintOf(ctx, color, finish, glint, width);
  ctx.fillRect(-size, -size, size * 2, size * 2);
  ctx.scale(half, half);
  // Lit from above.
  const shade = ctx.createLinearGradient(0, -1, 0, 1);
  shade?.addColorStop(0, "rgb(255 255 255 / 0.45)");
  shade?.addColorStop(0.45, "rgb(255 255 255 / 0)");
  shade?.addColorStop(1, "rgb(0 0 0 / 0.3)");
  if (shade) ctx.fillStyle = shade;
  ctx.fillRect(-1, -1, 2, 2);
  if (outline.detail) {
    ctx.lineWidth = 0.1;
    ctx.strokeStyle = "rgb(255 255 255 / 0.85)";
    ctx.stroke(new Path2D(outline.detail));
  }
  ctx.restore();
  if (shape !== "sparkle")
    for (let index = 0; index < 3; index += 1) {
      const angle = chance(seed, index, 1) * Math.PI * 2;
      const away = half * (0.3 + 0.7 * chance(seed, index, 2));
      const lit = Math.sin(phase + (index * Math.PI * 2) / 3);
      twinkle(ctx, Math.cos(angle) * away, Math.sin(angle) * away, half * 0.36 * lit);
    }
  ctx.restore();
};

type Frame = { shape: Shape; color: string; finish?: Finish | undefined; size: number };

/** A band around the picture, with stickers along it. */
export const drawFrame = (
  ctx: Context,
  { shape, color, finish, size }: Frame,
  glint: number,
  width: number,
  height: number,
) => {
  const band = size * 0.42;
  ctx.save();
  ctx.lineJoin = "miter";
  ctx.lineWidth = band;
  ctx.strokeStyle = paintOf(ctx, color, finish, glint, width);
  ctx.strokeRect(band / 2, band / 2, width - band, height - band);
  ctx.lineWidth = Math.max(1, band * 0.12);
  ctx.strokeStyle = "#ffffff";
  ctx.strokeRect(band, band, width - band * 2, height - band * 2);
  const across = Math.max(1, Math.round(width / (size * 1.7)));
  const down = Math.max(1, Math.round(height / (size * 1.7)));
  const inset = size / 2;
  const place = (index: number, count: number, length: number) =>
    inset + (index / count) * (length - inset * 2);
  const at = (x: number, y: number) =>
    drawSticker(ctx, { shape, color, finish, x, y, size }, glint, width);
  for (let index = 0; index < across; index += 1) {
    at(place(index, across, width), inset);
    at(place(index + 1, across, width), height - inset);
  }
  for (let index = 0; index < down; index += 1) {
    at(inset, place(index + 1, down, height));
    at(width - inset, place(index, down, height));
  }
  ctx.restore();
};
