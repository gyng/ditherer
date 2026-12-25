/**
 * Plans a stained glass window as a glazier does: first the shapes in the picture, whose outlines
 * become lead, then straight cuts through those that are too large for one pane.
 */
export type GlassPlan = {
  width: number;
  height: number;
  /** The pane of each pixel, from 0. */
  panes: Uint16Array;
  count: number;
  /** A number for each pane, clearly unlike those of the panes next to it. */
  tones: Uint8Array;
};

type PlanOptions = {
  /** About how wide a pane is, in pixels of the picture given. */
  size: number;
  /** From 0 to 1, how small a difference in color still makes an outline. */
  follow: number;
  /** From 0 to 1, how far cuts stray from the regular ones, and sizes from each other. */
  irregularity: number;
  seed: number;
};

const LEVELS = 512;

const chanceOf = (n: number, seed: number) => {
  const s = Math.sin(n * 127.1 + seed * 311.7 + 13.3) * 43758.5453;
  return s - Math.floor(s);
};

/** Light and two axes of color, in which distances are closer to how different colors look. */
const toOpponent = (rgba: Uint8ClampedArray, count: number) => {
  const out = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const r = rgba[i * 4] / 255;
    const g = rgba[i * 4 + 1] / 255;
    const b = rgba[i * 4 + 2] / 255;
    out[i * 3] = Math.sqrt(0.2126 * r * r + 0.7152 * g * g + 0.0722 * b * b);
    out[i * 3 + 1] = (r - g) * 0.7;
    out[i * 3 + 2] = ((r + g) / 2 - b) * 0.5;
    // What is cut out is a pane of its own.
    if (rgba[i * 4 + 3] < 128) out.set([-1, 0, 0], i * 3);
  }
  return out;
};

/** Evens out the areas and keeps their edges. */
const smooth = (from: Float32Array, width: number, height: number) => {
  const to = new Float32Array(from.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 3;
      let total = 0;
      let a = 0;
      let b = 0;
      let c = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          if (nx < 0 || nx >= width) continue;
          const n = (ny * width + nx) * 3;
          const da = from[n] - from[at];
          const db = from[n + 1] - from[at + 1];
          const dc = from[n + 2] - from[at + 2];
          const weight = 1 / (1 + (da * da + db * db + dc * dc) * 260);
          total += weight;
          a += from[n] * weight;
          b += from[n + 1] * weight;
          c += from[n + 2] * weight;
        }
      }
      to[at] = a / total;
      to[at + 1] = b / total;
      to[at + 2] = c / total;
    }
  }
  return to;
};

/** Each pixel takes the pane that most around it have, which rounds off the outlines. */
const vote = (panes: Int32Array, width: number, height: number) => {
  const out = new Int32Array(panes.length);
  const names = new Int32Array(25);
  const votes = new Int32Array(25);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = y * width + x;
      const own = panes[at];
      // Most places lie well inside a pane.
      if (
        x > 1 &&
        y > 1 &&
        x < width - 2 &&
        y < height - 2 &&
        panes[at - 2] === own &&
        panes[at + 2] === own &&
        panes[at - 2 * width] === own &&
        panes[at + 2 * width] === own &&
        panes[at - 2 * width - 2] === own &&
        panes[at - 2 * width + 2] === own &&
        panes[at + 2 * width - 2] === own &&
        panes[at + 2 * width + 2] === own
      ) {
        out[at] = own;
        continue;
      }
      let known = 0;
      let best = own;
      let most = 0;
      for (let dy = -2; dy <= 2; dy++) {
        const ny = Math.min(height - 1, Math.max(0, y + dy));
        for (let dx = -2; dx <= 2; dx++) {
          const pane = panes[ny * width + Math.min(width - 1, Math.max(0, x + dx))];
          let k = 0;
          while (k < known && names[k] !== pane) k++;
          if (k === known) {
            names[known] = pane;
            votes[known++] = 0;
          }
          if (++votes[k] > most) {
            most = votes[k];
            best = pane;
          }
        }
      }
      out[at] = best;
    }
  }
  return out;
};

/** Gives each connected part a number of its own, from 0. */
const separate = (panes: Int32Array, width: number) => {
  const out = new Int32Array(panes.length).fill(-1);
  const queue = new Int32Array(panes.length);
  let count = 0;
  for (let start = 0; start < panes.length; start++) {
    if (out[start] >= 0) continue;
    let end = 0;
    queue[end++] = start;
    out[start] = count;
    for (let i = 0; i < end; i++) {
      const at = queue[i];
      const x = at % width;
      const visit = (next: number) => {
        if (out[next] >= 0 || panes[next] !== panes[start]) return;
        out[next] = count;
        queue[end++] = next;
      };
      if (x > 0) visit(at - 1);
      if (x < width - 1) visit(at + 1);
      if (at >= width) visit(at - width);
      if (at < panes.length - width) visit(at + width);
    }
    count++;
  }
  return { panes: out, count };
};

/** Gives parts too small to cut from glass to the neighbor whose color is nearest. */
const absorb = (
  panes: Int32Array,
  count: number,
  colors: Float32Array,
  width: number,
  height: number,
  least: number,
) => {
  const parent = Int32Array.from({ length: count }, (_, i) => i);
  const root = (i: number) => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  const area = new Float64Array(count);
  const sum = new Float64Array(count * 3);
  panes.forEach((pane, i) => {
    area[pane]++;
    for (let k = 0; k < 3; k++) sum[pane * 3 + k] += colors[i * 3 + k];
  });
  const borders = new Set<number>();
  const note = (a: number, b: number) => {
    if (a !== b) borders.add(Math.min(a, b) * count + Math.max(a, b));
  };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = y * width + x;
      if (x < width - 1) note(panes[at], panes[at + 1]);
      if (y < height - 1) note(panes[at], panes[at + width]);
    }
  }
  const pairs = Array.from(borders, (key) => [Math.floor(key / count), key % count] as const);
  for (let pass = 0; pass < 12; pass++) {
    const near = new Map<number, { other: number; far: number }>();
    for (const [a, b] of pairs) {
      const p = root(a);
      const q = root(b);
      if (p === q || (area[p] >= least && area[q] >= least)) continue;
      let far = 0;
      for (let k = 0; k < 3; k++) far += (sum[p * 3 + k] / area[p] - sum[q * 3 + k] / area[q]) ** 2;
      if (area[p] < least && far < (near.get(p)?.far ?? Infinity)) near.set(p, { other: q, far });
      if (area[q] < least && far < (near.get(q)?.far ?? Infinity)) near.set(q, { other: p, far });
    }
    if (near.size === 0) break;
    for (const [small, { other }] of near) {
      const p = root(small);
      const q = root(other);
      if (p === q) continue;
      parent[p] = q;
      area[q] += area[p];
      for (let k = 0; k < 3; k++) sum[q * 3 + k] += sum[p * 3 + k];
    }
  }
  return panes.map(root);
};

/** The shapes: joins neighbors, the most alike first, unless an outline runs between them. */
const findShapes = (colors: Float32Array, width: number, height: number, tolerance: number) => {
  const count = width * height;
  const starts = new Int32Array(LEVELS + 1);
  const levels = new Uint16Array(count * 2);
  const levelOf = (a: number, b: number) => {
    const far = Math.hypot(
      colors[a * 3] - colors[b * 3],
      colors[a * 3 + 1] - colors[b * 3 + 1],
      colors[a * 3 + 2] - colors[b * 3 + 2],
    );
    return Math.min(LEVELS - 1, Math.floor(far * LEVELS * 1.5));
  };
  const each = (visit: (edge: number, a: number, b: number) => void) => {
    for (let i = 0; i < count; i++) {
      if (i % width < width - 1) visit(i * 2, i, i + 1);
      if (i < count - width) visit(i * 2 + 1, i, i + width);
    }
  };
  each((edge, a, b) => {
    levels[edge] = levelOf(a, b);
    starts[levels[edge] + 1]++;
  });
  for (let i = 0; i < LEVELS; i++) starts[i + 1] += starts[i];
  const order = new Int32Array(starts[LEVELS]);
  each((edge) => {
    order[starts[levels[edge]]++] = edge;
  });

  const parent = Int32Array.from({ length: count }, (_, i) => i);
  const root = (i: number) => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  const area = new Int32Array(count).fill(1);
  const inner = new Float32Array(count);
  for (const edge of order) {
    const i = edge >> 1;
    const a = root(i);
    const b = root(edge & 1 ? i + width : i + 1);
    if (a === b) continue;
    const far = levels[edge] / (LEVELS * 1.5);
    if (far > Math.min(inner[a] + tolerance / area[a], inner[b] + tolerance / area[b])) continue;
    parent[a] = b;
    area[b] += area[a];
    inner[b] = far;
  }
  return Int32Array.from({ length: count }, (_, i) => root(i));
};

/** Cuts what is too large straight across, where it is longest. */
const cut = (
  panes: Int32Array,
  count: number,
  width: number,
  most: number,
  irregularity: number,
  seed: number,
) => {
  const members: number[][] = Array.from({ length: count }, () => []);
  panes.forEach((pane, i) => members[pane].push(i));
  const out = new Int32Array(panes.length);
  let next = 0;
  while (members.length > 0) {
    const pixels = members.pop()!;
    const n = pixels.length;
    let mx = 0;
    let my = 0;
    for (const i of pixels) {
      mx += i % width;
      my += Math.floor(i / width);
    }
    mx /= n;
    my /= n;
    // The same place always gets the same chance, so that a video keeps its cuts.
    const chance = chanceOf(Math.round(mx / 3) + Math.round(my / 3) * 57, seed);
    let xx = 0;
    let yy = 0;
    let xy = 0;
    for (const i of pixels) {
      const dx = (i % width) - mx;
      const dy = Math.floor(i / width) - my;
      xx += dx * dx;
      yy += dy * dy;
      xy += dx * dy;
    }
    const angle = 0.5 * Math.atan2(2 * xy, xx - yy);
    const long = (xx + yy) / 2 + Math.hypot((xx - yy) / 2, xy);
    // Thin, winding shapes are too fragile for one pane, even if their area is small.
    const stretch = (12 * long) / n / Math.max(n, 1);
    const limit = most * (1 + irregularity * (chance * 1.4 - 0.5));
    if (n <= limit * 0.35 || (n <= limit && stretch < 4)) {
      for (const i of pixels) out[i] = next;
      next++;
      continue;
    }
    const lean = angle + (chanceOf(n, seed + 3) - 0.5) * irregularity * 0.9;
    const cx = Math.cos(lean);
    const cy = Math.sin(lean);
    const shift = (chance - 0.5) * irregularity * Math.sqrt(long / n) * 0.7;
    const one: number[] = [];
    const two: number[] = [];
    for (const i of pixels) {
      const along = ((i % width) - mx) * cx + (Math.floor(i / width) - my) * cy;
      (along < shift ? one : two).push(i);
    }
    if (one.length === 0 || two.length === 0) {
      for (const i of pixels) out[i] = next;
      next++;
    } else members.push(one, two);
  }
  return out;
};

const TONES = 24;

const toneOf = (panes: Int32Array, count: number, width: number, height: number) => {
  const beside: Set<number>[] = Array.from({ length: count }, () => new Set());
  // Two pixels apart, as the outlines are smoothed over about that far.
  const steps = [
    [1, 0],
    [0, 1],
    [1, 1],
    [-1, 1],
    [2, 0],
    [0, 2],
  ];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const pane = panes[y * width + x];
      for (const [dx, dy] of steps) {
        if (x + dx < 0 || x + dx >= width || y + dy >= height) continue;
        const other = panes[(y + dy) * width + x + dx];
        if (other === pane) continue;
        beside[pane].add(other);
        beside[other].add(pane);
      }
    }
  }
  const tones = new Uint8Array(count);
  for (let pane = 0; pane < count; pane++) {
    const taken = new Set([...beside[pane]].map((other) => tones[other]));
    const first = (pane * 7919) % TONES;
    let tone = 0;
    for (let i = 0; i < TONES; i++) {
      tone = 5 + ((first + i) % TONES) * 10;
      if (!taken.has(tone)) break;
    }
    tones[pane] = tone;
  }
  return tones;
};

export const planGlass = (
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  { size, follow, irregularity, seed }: PlanOptions,
): GlassPlan => {
  let colors = toOpponent(rgba, width * height);
  for (let i = 0; i < 4; i++) colors = smooth(colors, width, height);
  const area = size * size;
  const least = Math.max(3, area * 0.16);
  const tidy = (panes: Int32Array) => {
    const parts = separate(panes, width);
    return separate(absorb(parts.panes, parts.count, colors, width, height, least), width);
  };
  let shapes = tidy(findShapes(colors, width, height, area * (0.02 + 0.16 * (1 - follow) ** 2)));
  for (let i = 0; i < 2; i++) shapes.panes = vote(shapes.panes, width, height);
  shapes = tidy(shapes.panes);
  const pieces = tidy(cut(shapes.panes, shapes.count, width, area * 1.7, irregularity, seed));
  const { panes, count } = pieces;
  const tones = toneOf(panes, count, width, height);
  return { width, height, panes: Uint16Array.from(panes), count, tones };
};

/** The color of each pane, as RGBA. */
export const colorPanes = (
  { panes, count, tones }: GlassPlan,
  rgba: Uint8ClampedArray,
): Uint8Array => {
  const sums = new Float64Array(count * 4);
  panes.forEach((pane, i) => {
    const alpha = rgba[i * 4 + 3];
    for (let k = 0; k < 3; k++) sums[pane * 4 + k] += rgba[i * 4 + k] * alpha;
    sums[pane * 4 + 3] += alpha;
  });
  const out = new Uint8Array(count * 4);
  for (let pane = 0; pane < count; pane++) {
    const total = sums[pane * 4 + 3];
    for (let k = 0; k < 3; k++) out[pane * 4 + k] = total ? sums[pane * 4 + k] / total : 0;
    out[pane * 4 + 3] = tones[pane];
  }
  return out;
};
