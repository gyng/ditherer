import { COLOR, RANGE } from "../constants/controlTypes";
import { SURFACE, SURFACE_OPTION } from "../utils/shape";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
/** The net of light that waves throw on the ground. */
float netAt(vec2 w, float t) {
  float sum = 0.0;
  for (int i = 0; i < 2; i++) {
    vec2 q = w * (1.0 + 0.7 * float(i)) + float(i) * 5.0;
    q += (vec2(noise(q * 0.9 + t * 0.5), noise(q * 0.9 + 20.0 - t * 0.4)) - 0.5) * 1.5;
    vec2 id = floor(q), f = fract(q);
    float a = 8.0, b = 8.0;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
      vec2 o = vec2(x, y), h = hash2(id + o);
      float d = length(o + 0.5 + 0.38 * sin(t * 0.9 + 6.283 * h) - f);
      if (d < a) { b = a; a = d; } else b = min(b, d);
    }
    sum += pow(1.0 - clamp((b - a) * 1.15, 0.0, 1.0), 7.0);
  }
  return sum;
}
vec3 shade(vec2 p) {
  float t = u_time;
  vec2 q = p / u_res.y;
  vec2 sway = vec2(sin(q.y * 9.0 + t * 1.3) + 0.6 * sin(q.y * 21.0 - t * 1.9), cos(q.x * 8.0 + t * 1.1)) * 0.0035 * u_sway * u_res.y;
  p += sway;
  float far = 1.0 - nearAt(p), down = p.y / u_res.y;
  vec3 c = src(p);
  // Light gets lost on the way: red first.
  float way = u_depth * (0.35 + 1.3 * far);
  vec3 lost = 1.0 - u_water;
  c *= exp(-lost * way * 1.0);
  vec3 n = normalAt(p, u_res.y * 0.012, 1.3);
  float top = clamp(0.55 - n.y * 0.8, 0.0, 1.2);
  vec2 ground = vec2(q.x, q.y * 1.5 + far * 0.8) * 7.0 / (0.6 + 0.8 * (1.0 - far)) / 1.1;
  c *= 1.0 + netAt(ground, t) * top * u_light * 1.5 * (1.0 - 0.5 * far);
  vec3 water = u_water * mix(1.05, 0.28, smoothstep(0.0, 1.1, down));
  c = mix(c, water, 1.0 - exp(-way * 0.42));
  vec2 sun = vec2((u_lightX) * u_res.x / u_res.y, -0.35);
  vec2 to = q - sun;
  float angle = atan(to.x, to.y);
  float beams = noise(vec2(angle * 13.0 + t * 0.15, t * 0.22)) * noise(vec2(angle * 31.0 - t * 0.2, 4.0 + t * 0.3));
  beams = smoothstep(0.1, 0.9, beams) * exp(-length(to) * 1.2) * 1.7;
  c += (u_water * 0.7 + vec3(0.25, 0.32, 0.3)) * beams * u_rays * (0.45 + 0.55 * far);
  for (int i = 0; i < 3; i++) {
    float k = float(i), cell = 0.09 + 0.07 * k;
    vec2 w = q / cell + vec2(sin(q.y * 14.0 + t * 2.0 + k) * 0.12, t * (0.75 - 0.12 * k)) + k * 9.0, id = floor(w);
    vec2 at = fract(w) - 0.25 - 0.5 * hash2(id);
    float r = 0.05 + 0.13 * pow(hash(id + 2.0), 2.0), d = length(at);
    float on = 1.0 - step(u_bubbles * 0.5, hash(id + 8.0)), px = 1.0 / (cell * u_res.y);
    float inner = 1.0 - smoothstep(r - px, r + px, d);
    float ring = inner * smoothstep(r * 0.55, r, d);
    float shine = inner * (1.0 - smoothstep(0.0, r * 0.35 + px, length(at + r * vec2(0.4, 0.45))));
    c = mix(c, c * 1.08 + u_water * 0.12, inner * on) + (ring * 0.32 + shine * 0.75) * on * vec3(0.8, 0.97, 1.0);
  }
  return c;
}`;

const filter = shaderFilter({
  name: "Underwater",
  description: "Sinks the picture into the sea, with sunbeams, dancing light and bubbles",
  shader,
  animated: true,
  shape: true,
  optionTypes: {
    depth: {
      type: RANGE,
      range: [0, 3],
      step: 0.05,
      default: 1,
      desc: "How deep it is, and how much the water hides",
    },
    water: { type: COLOR, default: [24, 128, 150], desc: "Color of the water" },
    light: {
      type: RANGE,
      range: [0, 2],
      step: 0.05,
      default: 0.8,
      label: "Dancing light",
      desc: "The net of light that the waves throw on things",
    },
    rays: {
      type: RANGE,
      range: [0, 2],
      step: 0.05,
      default: 0.8,
      label: "Sunbeams",
      desc: "Sunbeams from above",
    },
    lightX: {
      type: RANGE,
      range: [0, 1],
      step: 0.01,
      default: 0.35,
      label: "Sun across",
      desc: "Where the sunbeams come from across",
    },
    bubbles: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.3,
      desc: "How many bubbles rise",
    },
    sway: {
      type: RANGE,
      range: [0, 3],
      step: 0.05,
      default: 1,
      desc: "How much the water bends the picture",
    },
    speed: {
      type: RANGE,
      range: [0, 3],
      step: 0.1,
      default: 1,
      desc: "How fast the water moves",
      rate: true,
    },
    surface: { ...SURFACE_OPTION, default: SURFACE.SHAPE },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
