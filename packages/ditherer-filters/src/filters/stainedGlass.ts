import { COLOR, RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

/**
 * The plan of the window: which panes there are, where, and in which color. Two pixels hold one
 * pane, first its place, size and whether it exists, then its color. Calm places get one large
 * pane in place of four.
 */
const plan = `
vec3 around(vec2 p, float r) {
  vec3 c = src(p);
  for (int i = 0; i < 6; i++) c += src(p + vec2(cos(float(i) * 1.0472), sin(float(i) * 1.0472)) * r);
  return c / 7.0;
}
void main() {
  ivec2 texel = ivec2(gl_FragCoord.xy);
  vec2 id = vec2(texel.x / 2, texel.y) - 1.0;
  if (any(greaterThan(id, u_res / u_cellSize + 2.0))) { fragColor = vec4(0.0); return; }
  vec2 group = floor(id / 2.0), corner = id - group * 2.0;
  vec3 m = vec3(0.0), s = vec3(0.0);
  for (int y = 0; y < 4; y++) for (int x = 0; x < 4; x++) {
    vec3 c = src((group + (vec2(x, y) + 0.5) / 4.0) * 2.0 * u_cellSize);
    m += c; s += c * c;
  }
  m /= 16.0;
  float busy = sqrt(max(dot(s / 16.0 - m * m, vec3(1.0)), 0.0));
  bool large = busy < 0.07 + 0.16 * hash(group + u_seed * 1.37 + 7.0);
  float size = large ? 2.0 : 1.0;
  vec2 from = large ? group * 2.0 : id;
  // Of a few places, the one with the least going on, so that lead falls on the outlines.
  vec2 best = vec2(0.5);
  float least = 1e9;
  for (int i = 0; i < 6; i++) {
    vec2 j = 0.5 + (hash2(from + float(i) * 13.7 + u_seed * 3.1) - 0.5) * mix(0.15, 1.0, u_irregularity);
    vec2 p = (from + j * size) * u_cellSize;
    vec3 c = src(p);
    float r = u_cellSize * size * 0.25;
    float change = distance(c, src(p + vec2(r, 0.0))) + distance(c, src(p - vec2(r, 0.0)))
      + distance(c, src(p + vec2(0.0, r))) + distance(c, src(p - vec2(0.0, r))) + 0.1 * hash(j);
    if (change < least) { least = change; best = j; }
  }
  if (texel.x % 2 == 0) {
    fragColor = vec4(best, size * 0.5, large && corner != vec2(0.0) ? 0.0 : 1.0);
    return;
  }
  vec2 p = (from + best * size) * u_cellSize;
  vec3 own = around(p, u_cellSize * 0.12), sum = own;
  float total = 1.0;
  for (int i = 0; i < 12; i++) {
    vec3 c = src(p + vec2(cos(float(i) * 2.4), sin(float(i) * 2.4)) * sqrt((float(i) + 0.5) / 12.0) * u_cellSize * size * 0.5);
    float w = exp(-dot(c - own, c - own) * 30.0);
    sum += c * w; total += w;
  }
  fragColor = vec4(sum / total, 1.0);
}`;

const shader = `
/** Which pane a place belongs to: its color, and in \`high\` a number to tell it from others. */
vec3 shade(vec2 p) {
  // Glass is cut in smooth curves.
  vec2 q = p + (vec2(noise(p / (u_cellSize * 1.4) + u_seed), noise(p / (u_cellSize * 1.4) + u_seed + 40.0)) - 0.5) * u_cellSize * 0.5 * u_irregularity;
  vec3 own = src(p) * 2.0;
  for (int i = 0; i < 8; i++) own += src(p + vec2(cos(float(i) * 0.7854), sin(float(i) * 0.7854)) * u_cellSize * ((i & 1) == 0 ? 0.12 : 0.24));
  own /= 10.0;
  vec2 base = floor(p / u_cellSize);
  float least = 1e9;
  vec3 color = own;
  for (int y = -3; y <= 2; y++) for (int x = -3; x <= 2; x++) {
    vec2 id = base + vec2(x, y);
    ivec2 at = ivec2(id + 1.0) * ivec2(2, 1);
    if (at.x < 0 || at.y < 0) continue;
    vec4 pane = texelFetch(u_flow, at, 0);
    if (pane.a < 0.5) continue;
    float size = pane.b > 0.75 ? 2.0 : 1.0;
    float d = distance(q, (id + pane.rg * size) * u_cellSize) / (u_cellSize * mix(1.0, size, 0.75));
    if (d > least) continue;
    vec3 tint = texelFetch(u_flow, at + ivec2(1, 0), 0).rgb;
    d += distance(own, tint) * u_follow * 5.0;
    if (d < least) {
      least = d; color = tint;
      high = hash(id + 3.0);
    }
  }
  return color;
}`;

const finish = `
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
  flow: plan,
  finish,
  optionTypes: {
    cellSize: {
      type: RANGE,
      range: [5, 60],
      step: 1,
      default: 26,
      label: "Pane size",
      desc: "Size of the small panes. Calm places get larger ones",
    },
    follow: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.6,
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
      label: "Light",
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
  },
});

export default defineFilter(filter);
