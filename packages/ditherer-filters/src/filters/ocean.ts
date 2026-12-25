import { COLOR, RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
/** Slope of the sea in xy and its height in z. Waves finer than a pixel are left out. */
vec3 seaAt(vec2 w, float pixel) {
  float angle = 0.0, rate = 1.0, push = 1.2, weight = 1.0, all_ = 0.0, height = 0.0;
  vec2 slope = vec2(0.0);
  for (int i = 0; i < 16; i++) {
    vec2 d = vec2(sin(angle), cos(angle));
    float x = dot(d, w) * rate + u_time * push;
    // Narrow crests between wide troughs. Each wave pushes the next ones along.
    float wave = exp(sin(x) - 1.0), rise = wave * cos(x);
    float kept = weight * (1.0 - smoothstep(0.6, 2.4, pixel * rate));
    slope += d * rise * rate * kept;
    height += wave * kept;
    all_ += weight;
    w -= d * rise * weight * 0.3;
    weight *= 0.81; rate *= 1.2; push *= 1.07; angle += 2.4;
  }
  return vec3(slope, height) / all_;
}
vec3 shade(vec2 p) {
  float line = u_horizon * u_res.y;
  if (p.y < line) return src(p);
  float down = (p.y - line) / u_res.y;
  float far = 0.55 / (down + 0.012);
  vec2 w = vec2((p.x / u_res.x - 0.5) * u_res.x / u_res.y * far, far) * 5.0 / u_size;
  float pixel = far * far * 9.0 / u_res.y / u_size;
  vec3 sea = seaAt(w + 40.0, pixel);
  vec2 slope = sea.xy * u_height;
  // What stands over the water is mirrored in it, stretched where the waves tilt.
  float tilt = clamp(slope.y, -1.0, 1.0);
  vec2 q = vec2(p.x + slope.x * u_res.x * 0.16, line - down * u_res.y * (1.0 + tilt * 0.9) - abs(tilt) * u_res.y * 0.07);
  q.y = abs(q.y);
  vec3 sky = area(q, 2.0 + pixel * 3.0);
  // Flat water mirrors far away, and lets one look into it close by.
  float look = clamp(down * 1.1 + 0.05 + slope.y * 0.35, 0.02, 1.0);
  float mirrors = 0.03 + 0.97 * pow(1.0 - look, 5.0);
  vec3 below = src(p + slope * u_res.y * 0.05);
  vec3 body = mix(u_water * (0.35 + 1.1 * sea.z), below * (0.35 + u_water), u_clear);
  // Thin crests let light through.
  body += u_water * smoothstep(0.38, 0.75, sea.z) * 0.8 * u_height;
  vec3 c = mix(body, sky, clamp(mirrors * 0.9 + 0.1, 0.0, 1.0));
  float glint = pow(max(0.0, 1.0 - length(slope - vec2(0.12, 0.3))), 14.0);
  c += sky * glint * 0.9;
  float crest = smoothstep(0.5, 0.78, sea.z * (0.75 + 0.35 * u_height));
  float lace = fbm(w * 5.0 + sea.xy * 3.0) * 0.6 + noise(w * 19.0) * 0.4;
  c = mix(c, vec3(0.93, 0.97, 1.0) * (0.55 + 0.6 * lum(sky)), u_foam * crest * smoothstep(0.35, 0.6, lace));
  return mix(src(p), c, clamp((p.y - line) * 0.7, 0.0, 1.0));
}`;

const filter = shaderFilter({
  name: "Ocean",
  description: "A sea that rolls in front of the picture and mirrors it",
  shader,
  animated: true,
  optionTypes: {
    horizon: {
      type: RANGE,
      range: [0, 1],
      step: 0.01,
      default: 0.55,
      desc: "Where the sea ends, from the top to the bottom",
    },
    height: {
      type: RANGE,
      range: [0, 2],
      step: 0.05,
      default: 0.8,
      label: "Wave height",
      desc: "How high the waves are",
    },
    size: {
      type: RANGE,
      range: [0.3, 4],
      step: 0.05,
      default: 1,
      label: "Wave size",
      desc: "How long the waves are",
    },
    foam: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.5,
      desc: "White water on the crests",
    },
    clear: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.35,
      label: "Clearness",
      desc: "How well one sees the picture through the water",
    },
    water: { type: COLOR, default: [14, 62, 82], desc: "Color of the deep water" },
    speed: {
      type: RANGE,
      range: [0, 3],
      step: 0.1,
      default: 1,
      desc: "How fast the waves run",
      rate: true,
    },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
