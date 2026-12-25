import { RANGE } from "../constants/controlTypes";
import { LIT_PAINT, STROKES } from "../utils/paintStrokes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `${STROKES}
/** The direction of whirls that do not depend on the picture. */
vec2 whirl(vec2 p) {
  vec2 q = p / (u_size * 14.0), id = floor(q), d = vec2(0.0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 i = id + vec2(x, y), r = q - i - hash2(i + 5.0);
    if (dot(r, r) > 2.2) continue;
    float side = hash(i + 9.0) < 0.5 ? -1.0 : 1.0;
    d += vec2(-r.y, r.x) * side * exp(-dot(r, r) * 2.2);
  }
  return d + vec2(0.12, 0.03);
}
vec4 layer(vec2 p, vec4 under, float w, float seed) {
  float cell = w * 1.15, reach = w * 2.1;
  vec2 base = floor(p / cell);
  vec4 sum = vec4(0.0);
  float total = 0.0, cover = 0.0;
  for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
    vec2 id = base + vec2(x, y), j = hash2(id + seed * 17.0);
    vec2 at = (id + 0.1 + 0.8 * j) * cell;
    if (dot(p - at, p - at) > (reach + w) * (reach + w)) continue;
    float own = hash(id + seed * 5.3 + 11.0), life = fract(u_time * 0.35 + own);
    vec4 f = flowAt(at);
    vec2 w2 = whirl(at), twice = f.rg * 2.0 - 1.0;
    float a = atan(w2.y, w2.x);
    vec2 t = normalize(mix(vec2(cos(2.0 * a), sin(2.0 * a)), twice, clamp(f.b * 2.2 - u_swirl * 0.8, 0.0, 1.0)) + 1e-4);
    vec2 dir = vec2(cos(0.5 * atan(t.y, t.x)), sin(0.5 * atan(t.y, t.x)));
    if (dot(dir, w2) < 0.0) dir = -dir;
    float moving = step(0.0001, abs(u_speed));
    vec2 d = p - at - dir * (life - 0.5) * w * 0.9 * moving;
    vec2 q = vec2(dot(d, dir), dot(d, vec2(-dir.y, dir.x)));
    if (length(vec2(q.x / reach, q.y / (w * 0.4))) > 1.3) continue;
    float hair = noise(vec2(q.x / w * 0.6 + own * 40.0, q.y / w * 5.0 + own * 9.0));
    float c = clamp((1.0 - length(vec2(q.x / reach, q.y / (w * 0.4))) - 0.2 * hair) * w * 0.5 + 0.5, 0.0, 1.0);
    c *= mix(1.0, smoothstep(0.0, 0.2, life) * smoothstep(1.0, 0.8, life), moving);
    if (c <= 0.004) continue;
    vec3 tone = dab(at, w * 0.5);
    float l = lum(tone);
    tone = max(mix(vec3(l), tone, 1.0 + 0.7 * u_color), 0.0);
    // Dark strokes lean to blue and light ones to yellow, side by side.
    float turn_ = hash(id + 3.1) - 0.5;
    tone += u_color * (vec3(0.16, 0.12, -0.12) * smoothstep(0.35, 0.9, l) + vec3(-0.06, -0.01, 0.13) * smoothstep(0.55, 0.1, l));
    tone *= 1.0 + turn_ * 0.5;
    float z = c * exp(10.0 * hash(id + seed * 3.7 + 29.0));
    sum += vec4(tone, 0.3 + 0.5 * hair + 0.2 * smoothstep(0.5, 0.0, abs(q.y / w))) * z;
    total += z;
    cover = max(cover, c);
  }
  return total > 0.0 ? mix(under, sum / total, cover) : under;
}
vec3 shade(vec2 p) {
  vec4 c = vec4(dab(p, u_size) * vec3(0.3, 0.38, 0.52) + vec3(0.0, 0.01, 0.05), 0.1);
  c = layer(p, c, u_size * 1.3, 1.0);
  c = layer(p, c, u_size * 0.85, 2.0);
  high = c.a;
  return c.rgb;
}`;

const finish = `${LIT_PAINT}
vec3 finish(vec2 p) { return litPaint(p, u_relief, u_relief * 0.6); }`;

const filter = shaderFilter({
  name: "Starry Swirls",
  description:
    "Short curling strokes that stream round the shapes and through the sky like Van Gogh's",
  shader,
  finish,
  flow: true,
  animated: true,
  optionTypes: {
    size: {
      type: RANGE,
      range: [3, 24],
      step: 0.5,
      default: 7,
      label: "Stroke width",
      desc: "Width of a stroke in pixels",
    },
    swirl: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.5,
      label: "Whirls",
      desc: "How far the whirls take over from the shapes",
    },
    color: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.6,
      desc: "How strong the blues and yellows are",
    },
    relief: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.2,
      desc: "How much the light picks out the paint",
    },
    speed: {
      type: RANGE,
      range: [0, 3],
      step: 0.1,
      default: 0.5,
      rate: true,
      desc: "How fast the strokes stream along",
    },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
