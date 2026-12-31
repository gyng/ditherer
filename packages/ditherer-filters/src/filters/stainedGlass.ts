import { COLOR, RANGE } from "../constants/controlTypes";
import { releasePooledCanvas, takePooledCanvas } from "../utils/index";
import { createEntryState } from "../utils/entryState";
import { colorPanes, planGlass, type GlassPlan } from "../utils/glassPanes";
import { numberOr, shaderFilter } from "../utils/shaderFilter";
import { defineFilter, type FilterCanvas } from "./types";

const optionTypes = {
  cellSize: {
    type: RANGE,
    range: [12, 120],
    step: 1,
    default: 42,
    label: "Pane size",
    desc: "About how wide a pane is. Larger shapes are cut into several",
  },
  follow: {
    type: RANGE,
    range: [0, 1],
    step: 0.05,
    default: 0.7,
    label: "Follow shapes",
    desc: "How closely the glass is cut along the shapes",
  },
  irregularity: {
    type: RANGE,
    range: [0, 1],
    step: 0.05,
    default: 0.7,
    desc: "How different the panes are from each other",
  },
  paint: {
    type: RANGE,
    range: [0, 1],
    step: 0.05,
    default: 0.5,
    label: "Painted details",
    desc: "How strongly lines and shade are painted onto the glass",
  },
  shine: {
    type: RANGE,
    range: [0, 1],
    step: 0.05,
    default: 0.6,
    label: "Light strength",
    desc: "How strongly the light shines through the glass",
  },
  leadingWidth: {
    type: RANGE,
    range: [1, 6],
    step: 0.5,
    default: 2.5,
    label: "Lead width",
    desc: "Width of the lead between the panes",
  },
  leadingColor: { type: COLOR, default: [22, 22, 24], label: "Lead", desc: "Color of the lead" },
  seed: { type: RANGE, range: [0, 999], step: 1, default: 42, desc: "Another set of panes" },
} as const;

// The shapes are looked for in a small copy, in which a pane is about this wide.
const PANE = 9;
const LONGEST = 320;
// Small panes in a large picture need a larger copy to have a shape at all.
const LEAST_PANE = 4;
const LONGEST_FINE = { video: 426, still: 800 };
// Planning a window takes several frames of a video, so a moving one keeps each for a while.
const LEAST_FRAMES = 12;
// Something small that moves changes little of the picture, but still needs its own lead.
const SMALL_CHANGE = { share: 0.004, frames: 30 };

type Window = { key: string; plan: GlassPlan | null; seen: Uint8ClampedArray; age: number };
const windowOf = createEntryState<Window>(() => ({
  key: "",
  plan: null,
  seen: new Uint8ClampedArray(),
  age: 0,
}));

/** How much of the picture has changed, from 0 to 1. */
const changeOf = (before: Uint8ClampedArray, now: Uint8ClampedArray) => {
  let changed = 0;
  let looked = 0;
  for (let i = 0; i < now.length; i += 28) {
    const far =
      Math.abs(before[i] - now[i]) +
      Math.abs(before[i + 1] - now[i + 1]) +
      Math.abs(before[i + 2] - now[i + 2]) +
      Math.abs(before[i + 3] - now[i + 3]);
    if (far > 60) changed++;
    looked++;
  }
  return changed / looked;
};

/** The pane of each pixel in the first rows, then the colors, and last how many rows are the first. */
export const preparePanes = (input: FilterCanvas, options: Record<string, unknown>) => {
  const numberOf = (key: "cellSize" | "follow" | "irregularity" | "seed") => {
    const { range, default: usual } = optionTypes[key];
    return Math.min(range[1], Math.max(range[0], numberOr(options[key], usual)));
  };
  const size = numberOf("cellSize");
  const isVideo = !!options._hasVideoInput;
  const longest = Math.max(input.width, input.height);
  const fine = LONGEST_FINE[isVideo ? "video" : "still"];
  const scale = Math.min(
    1,
    PANE / size,
    Math.max(LONGEST / longest, Math.min(LEAST_PANE / size, fine / longest)),
  );
  const width = Math.max(1, Math.round(input.width * scale));
  const height = Math.max(1, Math.round(input.height * scale));
  const small = takePooledCanvas(width, height);
  const context = small.getContext("2d", { willReadFrequently: true }) as CanvasRenderingContext2D;
  context.imageSmoothingQuality = "medium";
  context.clearRect(0, 0, width, height);
  context.drawImage(input as CanvasImageSource, 0, 0, width, height);
  const rgba = context.getImageData(0, 0, width, height).data;
  releasePooledCanvas(small);

  const plan = {
    size: Math.max(3, size * scale),
    follow: numberOf("follow"),
    irregularity: numberOf("irregularity"),
    seed: numberOf("seed"),
  };
  const key = [width, height, ...Object.values(plan), options._chainEntryId].join();
  // A WebGPU trial can be discarded or replayed using WebGL. Advance the
  // window only when the renderer actually consumes the prepared panes.
  const target = windowOf(options);
  const own = { ...target };
  own.age += 1;
  // Frames that start over are those of another run, such as an export.
  const goesOn = own.key === key && isVideo && options._frameIndex !== 0;
  const change = own.plan && goesOn ? changeOf(own.seen, rgba) : 1;
  // A new scene gets its window at once, and so does another place in a video that is paused.
  const isDue =
    change > 0.4 ||
    (change > 0.04 && own.age >= LEAST_FRAMES) ||
    (change > SMALL_CHANGE.share && !options._isAnimating) ||
    (change > SMALL_CHANGE.share && own.age >= SMALL_CHANGE.frames);
  if (!own.plan || isDue) {
    own.age = 0;
    own.key = key;
    own.plan = planGlass(rgba, width, height, plan);
    own.seen = rgba;
  }
  const { panes, count } = own.plan;
  const colorRows = Math.ceil(count / width);
  const data = new Uint8Array(width * (height + colorRows + 1) * 4);
  for (let i = 0; i < panes.length; i++) {
    data[i * 4] = panes[i] & 255;
    data[i * 4 + 1] = panes[i] >> 8;
  }
  data.set(colorPanes(own.plan, rgba), width * height * 4);
  data.set([height & 255, height >> 8], width * (height + colorRows) * 4);
  return {
    table: { width, height: height + colorRows + 1, data },
    commit() {
      Object.assign(target, own);
    },
  };
};

const shader = `
/** The color of the pane at a place, and in \`high\` a number to tell it from others. */
vec3 shade(vec2 p) {
  ivec2 all_ = textureSize(u_flow, 0);
  vec2 rows = floor(texelFetch(u_flow, ivec2(0, all_.y - 1), 0).rg * 255.0 + 0.5);
  ivec2 size = ivec2(all_.x, int(rows.x + rows.y * 256.0));
  vec2 q = p / u_res * vec2(size) - 0.5, base = floor(q + 0.5);
  // The outlines come from a small picture. Taking the pane that weighs most makes them smooth.
  int names[8];
  float weights[8];
  int known = 0, best = 0;
  float most = 0.0;
  for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
    vec2 at = base + vec2(x, y), d = at - q;
    vec2 pane = floor(texelFetch(u_flow, clamp(ivec2(at), ivec2(0), size - 1), 0).rg * 255.0 + 0.5);
    int id = int(pane.x + pane.y * 256.0), k = 0;
    for (; k < known; k++) if (names[k] == id) break;
    if (k == 8) continue;
    if (k == known) { names[k] = id; weights[k] = 0.0; known++; }
    weights[k] += exp(-dot(d, d) * 0.55);
    if (weights[k] > most) { most = weights[k]; best = id; }
  }
  vec4 pane = texelFetch(u_flow, ivec2(best % size.x, size.y + best / size.x), 0);
  high = pane.a;
  return pane.rgb;
}`;

export const finishPanes = `
vec3 finish(vec2 p) {
  vec4 pane = painted(p);
  float s = u_cellSize, own = pane.a;
  // Lead is wider in some places than in others, and swells where strips are soldered together.
  float w = u_leadingWidth * (0.42 + 0.3 * noise(p / (s * 1.3) + 12.0));
  float others = 0.0, all_ = 0.0;
  vec2 away = vec2(0.0);
  vec3 lit = vec3(0.0);
  vec4 second = pane;
  float joint = 0.0;
  for (int i = 0; i < 40; i++) {
    float r = sqrt((float(i) + 0.5) / 40.0), a = float(i) * 2.39996;
    vec2 d = vec2(cos(a), sin(a)) * r;
    vec4 c = painted(p + d * (w * 2.0 + 1.0));
    float weight = 1.0 - 0.6 * r;
    if (distance(c, pane) > 0.006) {
      others += weight; away += d * weight;
      if (distance(second, pane) < 0.006) second = c;
      else if (distance(c, second) > 0.006) joint += 0.2;
    }
    all_ += weight;
    lit += src(p + d * s * 0.9) * (1.0 / 40.0);
  }
  float line = others / all_;
  // Half of what is around belongs to others right on the seam, and less further out.
  float lead = smoothstep(0.17, 0.27, line + 0.05 * min(joint, 1.0));
  // The glass: stronger colors than on paper, streaks, waves and bubbles from the making.
  vec3 c = pane.rgb;
  float g = lum(c);
  c = max(mix(vec3(g), c, 1.0 + 0.75 * u_shine), 0.0);
  c = pow(c, vec3(1.0 - 0.18 * u_shine));
  vec2 q = turn(own * 6.283) * p / s;
  float streak = fbm(vec2(q.x * 0.35, q.y * 2.6) + own * 70.0), wave = noise(q * 1.7 + own * 30.0);
  c *= 1.0 + u_shine * (0.75 * (streak - 0.5) + 0.3 * (wave - 0.5) + 0.35 * (own - 0.5));
  c *= 1.0 + u_shine * vec3(0.1, 0.0, -0.1) * (noise(q * 0.9 + 8.0) - 0.5) * 2.0;
  float bubble = hash(floor(p / 5.0) + 61.0);
  c += u_shine * 0.16 * step(0.985, bubble) * inside(length(fract(p / 5.0) - 0.5) * 5.0 - 1.1);
  // Details are painted onto the glass in dark brown and fired.
  float here = lum(src(p)), near = 0.0;
  for (int i = 0; i < 8; i++) near += lum(src(p + vec2(cos(float(i) * 0.7854), sin(float(i) * 0.7854)) * max(2.0, s * 0.16)));
  float trace = smoothstep(0.03, 0.16, near / 8.0 - here) * 0.9 + smoothstep(0.06, 0.5, lum(pane.rgb) - here) * 0.55;
  c = mix(c, c * vec3(0.16, 0.1, 0.07), clamp(trace, 0.0, 1.0) * u_paint);
  // Light spreads past the seams from bright glass.
  c += lit * lit * 0.16 * u_shine;
  // Lead is round, so its side to the light shines a little.
  vec2 slope = away / max(others, 0.001);
  float sheen = clamp(0.5 + dot(slope, vec2(0.7, 0.7)) * 0.8, 0.0, 1.0);
  vec3 metal = u_leadingColor * (0.7 + 0.7 * sheen) + vec3(0.05, 0.055, 0.06) * sheen * (0.6 + 0.8 * noise(p * 0.6)) + lit * lit * 0.07 * u_shine;
  // Next to it lies a thin shadow.
  c *= 1.0 - 0.35 * smoothstep(0.02, 0.2, line);
  return mix(c, metal, lead);
}`;

const filter = shaderFilter({
  name: "Stained Glass",
  description: "A window of colored glass, cut along the shapes and held together by lead",
  shader,
  table(input, options) {
    const { table, commit } = preparePanes(input, options);
    commit();
    return table;
  },
  finish: finishPanes,
  optionTypes,
});

export default defineFilter(filter);
