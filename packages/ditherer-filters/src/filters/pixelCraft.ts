import { BOOL, COLOR, ENUM, RANGE, STRING } from "../constants/controlTypes";
import { THEMES } from "../palettes/user";
import { rgba2oklaba, cloneCanvas } from "../utils/index";
import { defineFilter, type FilterOptionDefinitions, type FilterOptionValues } from "./types";
import { shaderFilter } from "../utils/shaderFilter";
import { DITHER_LEVELS_GLSL } from "./ditherLevelsContracts";
import { SRGB_GLSL } from "./opticalConvolutionContracts";

const range = (low: number, high: number, value: number, desc: string) => ({
  type: RANGE,
  range: [low, high],
  default: value,
  step: 1,
  desc,
});
const rgb = ([r, g, b]: number[]) => (r << 16) | (g << 8) | b;
const distance = (a: number, b: number) =>
  2 * ((a >> 16) - (b >> 16)) ** 2 +
  4 * (((a >> 8) & 255) - ((b >> 8) & 255)) ** 2 +
  ((a & 255) - (b & 255)) ** 2;
export function craftOptions(optionTypes: FilterOptionDefinitions, given: FilterOptionValues) {
  const o = { ...given };
  for (const [key, v] of Object.entries(optionTypes)) {
    if ("range" in v) {
      const n = Number(o[key]);
      o[key] = Number.isFinite(n)
        ? Math.max(v.range[0], Math.min(v.range[1], Math.round(n)))
        : v.default;
    } else if (!(key in o)) o[key] = v.default;
  }
  return o;
}
function craft(
  name: string,
  optionTypes: FilterOptionDefinitions,
  run: (a: Int32Array, w: number, o: FilterOptionValues) => void,
) {
  const defaults = Object.fromEntries(Object.entries(optionTypes).map(([k, v]) => [k, v.default]));
  return defineFilter({
    name,
    optionTypes,
    defaults,
    options: defaults,
    ...(run === optimize
      ? {
          history: { prevOutput: true },
          usesHistory: (options: FilterOptionValues) =>
            options.mode === "image" && Number(options.stability) > 0,
        }
      : {}),
    noGL: "Sequential region and palette decisions",
    func(input, given = {}) {
      const source = input.getContext("2d");
      if (!source) return input;
      const result = cloneCanvas(input, false);
      const ctx = result.getContext("2d")!;
      const { width: w, height: h } = result;
      const image = source.getImageData(0, 0, w, h),
        d = image.data;
      const a = new Int32Array(w * h);
      for (let i = 0, j = 0; i < a.length; i++, j += 4)
        a[i] = d[j + 3] ? (d[j] << 16) | (d[j + 1] << 8) | d[j + 2] : -1;
      run(a, w, craftOptions(optionTypes, given));
      for (let i = 0, j = 0; i < a.length; i++, j += 4)
        if (a[i] >= 0) {
          d[j] = a[i] >> 16;
          d[j + 1] = (a[i] >> 8) & 255;
          d[j + 2] = a[i] & 255;
        }
      ctx.putImageData(image, 0, 0);
      return result;
    },
  });
}

// Flood each four-connected region once. Only original neighbors get a vote.
export function clean(
  a: Int32Array,
  w: number,
  minimum: number,
  locked = new Set<number>(),
  tolerance = 255,
) {
  if (minimum <= 1) return;
  const seen = new Uint8Array(a.length),
    queue = new Int32Array(a.length),
    votes = new Map<number, number>(),
    original = a.slice();
  for (let i = 0; i < a.length; i++) {
    const c = original[i];
    if (seen[i] || c < 0 || locked.has(c)) continue;
    let end = 1;
    queue[0] = i;
    seen[i] = 1;
    votes.clear();
    for (let j = 0; j < end; j++) {
      const k = queue[j];
      for (let dir = 0; dir < 4; dir++) {
        if ((dir === 0 && k % w === 0) || (dir === 1 && k % w === w - 1)) continue;
        const p = k + (dir === 0 ? -1 : dir === 1 ? 1 : dir === 2 ? -w : w);
        if (p < 0 || p >= a.length || original[p] < 0) continue;
        const b = original[p];
        if (b === c) {
          if (!seen[p]) {
            seen[p] = 1;
            queue[end++] = p;
          }
        } else if (end < minimum) votes.set(b, (votes.get(b) ?? 0) + 1);
      }
    }
    if (end >= minimum) continue;
    let winner = c,
      best = 0;
    for (const [b, n] of votes)
      if (n > best && distance(c, b) <= 7 * tolerance * tolerance) {
        winner = b;
        best = n;
      }
    for (let j = 0; j < end; j++) a[queue[j]] = winner;
  }
}
const perceptualOption = {
  type: BOOL,
  default: false,
  desc: "Match palette colors by OKLab distance instead of weighted RGB.",
};
function metric(useLab: unknown) {
  if (!useLab) return distance;
  const cache = new Map<number, number[]>();
  const lab = (c: number) => {
    const old = cache.get(c);
    if (old) return old;
    const v = rgba2oklaba([c >> 16, (c >> 8) & 255, c & 255, 255]);
    if (cache.size < 65536) cache.set(c, v);
    return v;
  };
  return (c: number, b: number) => {
    const x = lab(c),
      y = lab(b);
    return 7 * 255 ** 2 * ((x[0] - y[0]) ** 2 + (x[1] - y[1]) ** 2 + (x[2] - y[2]) ** 2);
  };
}
function closest(
  c: number,
  palette: number[],
  cost?: Map<number, number>,
  penalty = 0,
  measure = distance,
) {
  let best = Infinity,
    result = c;
  for (const b of palette) {
    const score = measure(c, b) + (cost?.get(b) ?? 1) * penalty;
    if (score < best) {
      best = score;
      result = b;
    }
  }
  return result;
}

// Bounded histogram for photographs. Select frequent, well-separated representatives.
function representatives(counts: Map<number, number>, limit: number, initial: number[] = []) {
  const result = initial.slice();
  if (!result.length) {
    let best = 0,
      first = 0;
    for (const [c, n] of counts)
      if (n > best) {
        best = n;
        first = c;
      }
    if (best) result.push(first);
  }
  if (!result.length || result.length >= limit) return result;
  // Keep first-appearance order and double precision, but avoid repeating
  // a map lookup and square root for each new representative.
  const colors = new Int32Array(counts.size),
    weights = new Float64Array(counts.size),
    scores = new Float64Array(counts.size);
  let i = 0;
  for (const [c, n] of counts) {
    colors[i] = c;
    weights[i] = Math.sqrt(n);
    scores[i++] = initial.length ? distance(c, closest(c, initial)) : Infinity;
  }
  while (result.length < limit) {
    const last = result[result.length - 1];
    let best = 0,
      next = 0;
    for (let j = 0; j < colors.length; j++) {
      const c = colors[j];
      scores[j] = Math.min(scores[j], distance(c, last));
      const score = scores[j] * weights[j];
      if (score > best) {
        best = score;
        next = c;
      }
    }
    if (!best) break;
    result.push(next);
  }
  return result;
}
const exactLimit = 4096;
const cell = (c: number) => ((c >> 9) & 0x7c00) | ((c >> 6) & 0x3e0) | ((c >> 3) & 31);
/**
 * Counts up to 4096 colors exactly. Later shades share cells of 5 bits per channel, each
 * represented by the mean of its pixels. Black, white and locked colors always stay exact, so
 * that the ends of the range survive and the palette knows which places are taken.
 */
function histogram(length: number, read: (i: number) => number, locked: Iterable<number> = []) {
  const counts = new Map<number, number>();
  let i = 0;
  for (; i < length && counts.size <= exactLimit; i++) {
    const c = read(i);
    if (c >= 0) counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  if (i >= length) return counts;
  const kept = new Set([0, 0xffffff, ...locked]),
    exact = new Uint8Array(32768),
    // Pixels in each cell, and how far each channel lies above its start in all.
    bins = new Uint32Array(32768 * 4),
    order: number[] = [];
  for (const colors of [counts.keys(), kept])
    for (const c of colors) exact[cell(c)] |= 1 << (c & 7);
  for (; i < length; i++) {
    const c = read(i);
    if (c < 0) continue;
    const at = cell(c);
    if (exact[at] & (1 << (c & 7)) && (counts.has(c) || kept.has(c))) {
      counts.set(c, (counts.get(c) ?? 0) + 1);
      continue;
    }
    const bin = at * 4;
    if (!bins[bin]++) order.push(c & 0xf8f8f8);
    bins[bin + 1] += (c >> 16) & 7;
    bins[bin + 2] += (c >> 8) & 7;
    bins[bin + 3] += c & 7;
  }
  for (const start of order) {
    const bin = cell(start) * 4,
      n = bins[bin];
    const mean =
      start + rgb([bins[bin + 1], bins[bin + 2], bins[bin + 3]].map((sum) => Math.round(sum / n)));
    counts.set(mean, (counts.get(mean) ?? 0) + n);
  }
  return counts;
}
// Whole-frame compute passes can reuse the exact histogram and palette
// without allocating the CPU renderer's intermediate image.
export function framePalette(pixels: Uint8Array, limit: number, locked: number[]) {
  const counts = histogram(
    pixels.length >> 2,
    (i) =>
      pixels[i * 4 + 3] ? (pixels[i * 4] << 16) | (pixels[i * 4 + 1] << 8) | pixels[i * 4 + 2] : -1,
    locked,
  );
  return representatives(
    counts,
    limit,
    locked.filter((c) => counts.has(c)),
  );
}
export function reduceColors(
  a: Int32Array,
  w: number,
  tile: number,
  limit: number,
  cohesion: number,
  perceptual = false,
) {
  const measure = metric(perceptual);
  const h = a.length / w,
    cache = new Map<number, number>();
  for (let y = 0; y < h; y += tile)
    for (let x = 0; x < w; x += tile) {
      const right = Math.min(w, x + tile),
        bottom = Math.min(h, y + tile);
      cache.clear();
      const across = right - x;
      const counts = histogram(
        across * (bottom - y),
        (i) => a[(y + Math.floor(i / across)) * w + x + (i % across)],
      );
      if (counts.size <= limit && !cohesion) continue;
      const palette = representatives(counts, limit);
      for (let r = y; r < bottom; r++)
        for (let k = r * w + x; k < r * w + right; k++) {
          const c = a[k];
          if (c < 0) continue;
          let match = cache.get(c);
          if (match === undefined) {
            match = closest(c, palette, undefined, 0, measure);
            if (cache.size < 65536) cache.set(c, match);
          }
          // Reward sharing an already committed boundary, with twice the reward at corners.
          if (cohesion) {
            const left = k % w > x ? a[k - 1] : -1,
              above = r > y ? a[k - w] : -1;
            const bias = cohesion * cohesion * 2;
            const score = (b: number) =>
              measure(c, b) - bias * (Number(b === left) + Number(b === above));
            if (left >= 0 && score(left) < score(match)) match = left;
            if (above >= 0 && score(above) < score(match)) match = above;
          }
          a[k] = match;
        }
    }
}
const minimum = range(
  1,
  32,
  1,
  "Replace islands smaller than this many connected pixels. One leaves dithering intact.",
);
export const orphanCleanup = craft(
  "Orphan Pixel Cleanup",
  {
    minimum: { ...minimum, default: 2 },
    tolerance: range(0, 255, 255, "Lower to protect contrasting details"),
  },
  (a, w, o) => clean(a, w, Number(o.minimum), undefined, Number(o.tolerance)),
);
export const tileRestriction = craft(
  "Tile Palette Restriction",
  {
    tile: range(2, 64, 8, "Width and height of each tile"),
    colors: range(1, 16, 4, "Maximum colors per tile"),
  },
  (a, w, o) => reduceColors(a, w, Number(o.tile), Number(o.colors), 0),
);
export const clusterQuantize = craft(
  "Cluster Quantize",
  {
    scope: {
      type: ENUM,
      default: "image",
      options: [
        { name: "Whole image", value: "image" },
        { name: "Tiles", value: "tiles" },
      ],
      desc: "Choose one palette for the picture or a separate palette per tile",
    },
    tile: {
      ...range(2, 64, 8, "Width and height of each tile"),
      visibleWhen: (o) => o.scope === "tiles",
    },
    tileColors: {
      ...range(1, 16, 4, "Maximum colors per tile"),
      visibleWhen: (o) => o.scope === "tiles",
    },
    colors: {
      ...range(2, 64, 12, "Number of representative colors"),
      visibleWhen: (o) => o.scope !== "tiles",
    },
    perceptual: perceptualOption,
    cohesion: range(0, 100, 48, "Favor colors of adjacent pixels"),
  },
  (a, w, o) => {
    const tiles = o.scope === "tiles";
    reduceColors(
      a,
      w,
      tiles ? Number(o.tile) : Math.max(w, a.length / w),
      Number(tiles ? o.tileColors : o.colors),
      Number(o.cohesion),
      !!o.perceptual,
    );
  },
);

const free = THEMES.WPLACE_SIMPLE.map(rgb),
  full = THEMES.WPLACE_COMPLETE.map(rgb);
const hexes = (text: unknown) =>
  String(text ?? "")
    .match(/[0-9a-f]{6}/gi)
    ?.slice(0, 64)
    .map((s) => parseInt(s, 16)) ?? [];
export function optimizerInks(o: FilterOptionValues) {
  const background = Array.isArray(o.background) ? rgb(o.background) : 0xffffff;
  const fixed = new Set(hexes(o.locked));
  const costs = new Map<number, number>();
  if (o.mode === "economy") for (const c of full) if (!free.includes(c)) costs.set(c, 3);
  for (const m of String(o.costs ?? "").matchAll(/([0-9a-f]{6})\s*=\s*(\d+(?:\.\d+)?)/gi))
    costs.set(parseInt(m[1], 16), Math.min(100, Number(m[2])));
  const target =
    o.mode === "free"
      ? free
      : o.mode === "economy"
        ? full
        : o.mode === "custom"
          ? hexes(o.inks)
          : [];
  const penalty = Number(o.savings ?? 20) ** 2 * 3;
  return { background, fixed, locked: new Set([background, ...fixed]), costs, target, penalty };
}
export function optimize(a: Int32Array, w: number, o: FilterOptionValues) {
  if (o.mode === "cleanup")
    return clean(
      a,
      w,
      Number(o.islandSize ?? 2),
      new Set(hexes(o.locked)),
      Number(o.tolerance ?? 255),
    );
  const { background, fixed, locked, costs, target, penalty } = optimizerInks(o);
  const measure = metric(o.perceptual);
  const cache = new Map<number, number>();
  const protectedPixels = fixed.size ? new Uint8Array(a.length) : null;
  let visible = 0;
  for (let i = 0; i < a.length; i++) {
    const c = a[i];
    if (c < 0) continue;
    visible++;
    if (protectedPixels && fixed.has(c)) protectedPixels[i] = 1;
    if (!fixed.has(c) && c !== background && target.length) {
      if (!cache.has(c) && cache.size < 65536)
        cache.set(c, closest(c, target, costs, penalty, measure));
      a[i] = cache.get(c) ?? closest(c, target, costs, penalty, measure);
    }
  }
  const counts = histogram(a.length, (i) => a[i], locked);
  const initial = [...locked].filter(
    (c) => counts.has(c) || (c === background && Number(o.budget) < 100),
  );
  const palette = representatives(counts, Number(o.colors ?? 32), initial);
  const prev = o._prevOutput,
    stability = Number(o.stability);
  if (
    o.mode === "image" &&
    stability > 0 &&
    prev instanceof Uint8ClampedArray &&
    prev.length === 4 * a.length
  ) {
    const seen = new Set<number>();
    for (let j = 0; j < prev.length && seen.size < 128; j += 4) {
      if (prev[j + 3] === 255) seen.add((prev[j] << 16) | (prev[j + 1] << 8) | prev[j + 2]);
    }
    const candidates = [...seen].filter((c) => !locked.has(c) && !palette.includes(c));
    for (let i = initial.length; i < palette.length && candidates.length; i++) {
      const old = closest(palette[i], candidates);
      if (distance(old, palette[i]) <= 7 * stability * stability) {
        palette[i] = old;
        candidates.splice(candidates.indexOf(old), 1);
      }
    }
  }

  cache.clear();
  for (let i = 0; i < a.length; i++) {
    const c = a[i];
    if (c < 0 || locked.has(c)) continue;
    let b = cache.get(c);
    if (b === undefined) {
      b = closest(c, palette, costs, penalty, measure);
      if (cache.size < 65536) cache.set(c, b);
    }
    a[i] = b;
  }
  clean(a, w, Number(o.minimum ?? 1), locked);
  if (!(Number(o.budget) < 100)) return;
  // Histogram cutoff keeps memory bounded and resolves equal scores in scan order.
  const bins = new Uint32Array(65536),
    scores = new Uint16Array(a.length);
  let remaining = Math.floor((visible * Number(o.budget)) / 100);
  for (let i = 0; i < a.length; i++) {
    const c = a[i];
    if (c < 0 || c === background) continue;
    if (protectedPixels?.[i]) {
      remaining--;
      continue;
    }
    const edge =
      (i % w && a[i - 1] >= 0 ? distance(a[i - 1], c) : 0) +
      (i >= w && a[i - w] >= 0 ? distance(a[i - w], c) : 0);
    scores[i] = Math.min(
      65535,
      1 +
        (Math.sqrt(distance(c, background) + (edge * Number(o.detail ?? 50)) / 50) * 20) /
          Math.max(0.1, costs.get(c) ?? 1),
    );
    bins[scores[i]]++;
  }
  let cut = 65535;
  while (cut > 0 && remaining > bins[cut]) remaining -= bins[cut--];
  for (let i = 0; i < a.length; i++)
    if (scores[i] && (scores[i] < cut || (scores[i] === cut && remaining-- <= 0)))
      a[i] = background;
}
const reducing = (o: FilterOptionValues) => o.mode !== "cleanup";
export const paletteOptimizer = craft(
  "Palette Optimizer",
  {
    mode: {
      type: ENUM,
      default: "image",
      options: [
        { name: "Image colors", value: "image" },
        { name: "Wplace Free", value: "free" },
        { name: "Wplace Economy", value: "economy" },
        { name: "Custom", value: "custom" },
        {
          name: "Orphan Pixel Cleanup",
          value: "cleanup",
          desc: "Merge tiny islands without reducing the palette",
        },
      ],
      desc: "Economy weights unlockable colors three times as much. These are relative weights.",
    },
    perceptual: {
      ...perceptualOption,
      visibleWhen: (o: FilterOptionValues) => o.mode !== "cleanup",
    },
    stability: {
      ...range(
        0,
        40,
        0,
        "Reuse similar colors from the previous frame. Higher values reduce flicker, but small changes may not show.",
      ),
      visibleWhen: (o) => o.mode === "image",
    },
    inks: {
      type: STRING,
      default: "000000 ffffff",
      visibleWhen: (o) => o.mode === "custom",
      desc: "Up to 64 hex colors separated by spaces",
    },
    islandSize: { ...minimum, default: 2, visibleWhen: (o) => !reducing(o) },
    tolerance: {
      ...range(0, 255, 255, "Lower to protect contrasting details"),
      visibleWhen: (o) => !reducing(o),
    },
    colors: {
      ...range(2, 64, 32, "Maximum colors including background. Locks take priority."),
      visibleWhen: reducing,
    },
    background: {
      visibleWhen: reducing,
      type: COLOR,
      default: [255, 255, 255],
      desc: "Color of the empty canvas. It need not be in the palette, and its pixels do not count as filled.",
    },
    budget: {
      visibleWhen: reducing,
      ...range(0, 100, 100, "Maximum percentage of visible pixels to fill. Locks take priority."),
    },
    detail: {
      ...range(0, 100, 50, "Prioritize edges when reducing coverage"),
      visibleWhen: reducing,
    },
    minimum: { ...minimum, visibleWhen: reducing },
    savings: {
      ...range(0, 100, 20, "How much color accuracy to trade for cheaper inks"),
      visibleWhen: reducing,
    },
    costs: {
      visibleWhen: reducing,
      type: STRING,
      default: "",
      desc: "Relative costs, e.g. ff0000=3 0066ff=2. Unlisted colors cost one.",
    },
    locked: {
      type: STRING,
      default: "",
      desc: "Keep these original colors unchanged. Enter hex codes separated by spaces.",
    },
  },
  optimize,
);
const { optionTypes: edgeUniforms, ...edgeShader } = shaderFilter({
  name: "Edge-aware Dither",
  description: "Ordered color steps with quieter outlines",
  optionTypes: {
    levels: range(2, 16, 3, "Steps per channel"),
    protection: range(0, 100, 80, "Suppress dots at high contrast edges"),
    // Set from the linear light setting of the app. Not an option of the filter.
    light: { type: BOOL, default: false },
  },
  shader: `
 ${SRGB_GLSL}
 ${DITHER_LEVELS_GLSL}
 vec3 shade(vec2 p){
 vec3 c=src(p);float edge=0.0;
 for(int i=0;i<4;i++){
 vec2 d=i<2?vec2(i==0?1:-1,0):vec2(0,i==2?1:-1);
 edge=max(edge,length(c-src(p+d)));
 }
 ivec2 q=ivec2(p)%4;
 const int order[16]=int[16](0,8,2,10,12,4,14,6,3,11,1,9,15,7,13,5);
 float t=(float(order[q.y*4+q.x])+0.5)/16.0-0.5;
 float n=max(1.0,floor(u_levels)-1.0);
 t*=1.0-smoothstep(0.03,0.45,edge)*u_protection*0.01;
 if(u_light>0.5) return dl_pickLevel(c,vec3(0.5-t),vec3(n+1.0),true,false);
 return floor(c*n+0.5+t)/n;
 }`,
});
const edgeOptions = { ...edgeUniforms },
  edgeDefaults = { ...edgeShader.defaults };
delete edgeOptions.light;
delete edgeDefaults.light;
export const edgeDither = defineFilter({
  ...edgeShader,
  optionTypes: edgeOptions,
  options: edgeDefaults,
  defaults: edgeDefaults,
  func: (input, given: FilterOptionValues = {}) =>
    edgeShader.func(input, { ...given, light: !!given._linearize }),
});
