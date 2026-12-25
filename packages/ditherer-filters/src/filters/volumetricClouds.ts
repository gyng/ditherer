import { COLOR, ENUM, RANGE } from "../constants/controlTypes";
import { SURFACE, SURFACE_OPTION } from "../utils/shape";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
float noise3(vec3 p) {
  // Two slices of flat noise, blended.
  float z = floor(p.z), f = p.z - z;
  f = f * f * (3.0 - 2.0 * f);
  return mix(noise(p.xy + z * vec2(37.0, 17.0)), noise(p.xy + (z + 1.0) * vec2(37.0, 17.0)), f);
}
float cloudAt(vec3 q, bool fine) {
  float h = q.y - 1.0;
  if (h < 0.0 || h > 1.0) return 0.0;
  vec3 w = vec3(q.x, q.z, q.y * 1.3) * 1.7 / u_size + vec3(u_time * 0.2, u_time * 0.08, 0.0);
  float d = noise3(w * 0.8) * 0.5 + noise3(w * 1.9 + 5.0) * 0.28;
  if (fine) d += noise3(w * 4.3 + vec3(0.0, 0.0, u_time * 0.06)) * 0.17 + noise3(w * 9.7) * 0.09;
  else d += 0.13;
  // Flat below, billowing above.
  float shape_ = smoothstep(0.0, 0.12, h) * (1.0 - smoothstep(0.35, 1.0, h));
  return clamp((d - (1.0 - u_cover * 0.75) + 0.22 * shape_ - 0.05) * 6.0, 0.0, 1.0) * shape_;
}
float skyAt(vec2 p) {
  float up = 1.0 - smoothstep(u_horizon - 0.12, u_horizon + 0.02, p.y / u_res.y);
  if (u_where < 0.5) return 1.0;
  if (u_where < 1.5) return up;
  // Sky is smooth, and bright or blue.
  float s = max(3.0, u_res.y * 0.012), rough = 0.0;
  vec3 c = area(p, s);
  for (int i = 0; i < 6; i++) {
    float a = float(i) * 1.0472;
    rough += abs(lum(src(p + vec2(cos(a), sin(a)) * s)) - lum(c));
  }
  float blue = c.b - c.r;
  float likely = smoothstep(0.35, 0.65, lum(c) + max(blue, 0.0) * 1.5) * (1.0 - smoothstep(0.12, 0.4, rough));
  return up * likely * smoothstep(-0.18, -0.02, blue);
}
vec3 shade(vec2 p) {
  vec3 back = src(p);
  float sky = skyAt(p) * (1.0 - u_behind * smoothstep(0.4, 0.7, nearAt(p)));
  if (sky < 0.01) return back;
  // Everywhere, there is no ground.
  float line = u_where < 0.5 ? max(u_horizon, 1.05) : max(u_horizon, 0.05);
  float aspect = u_res.x / u_res.y;
  vec2 v = vec2((p.x / u_res.x - 0.5) * aspect, line - p.y / u_res.y);
  vec3 ray = normalize(vec3(v.x, max(v.y, 0.0) * 0.6 + 0.06, 0.95));
  vec2 s = vec2((u_lightX - 0.5) * aspect, line - u_lightY);
  vec3 sun = normalize(vec3(s.x, max(s.y, 0.02) * 0.6 + 0.06, 0.95));
  // Light comes from the sun, and always a little from above.
  vec3 toward = normalize(sun + vec3(0.0, 0.6, 0.0));
  float from = 1.0 / ray.y, till = min(2.0 / ray.y, from + 9.0);
  float len = (till - from) / 40.0;
  float at = from + len * fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
  float facing = dot(ray, sun);
  // Edges in front of the sun shine.
  float phase = 0.86 + 0.5 * pow(max(facing, 0.0), 24.0) + 0.12 * pow(max(facing, 0.0), 4.0);
  vec3 sum = vec3(0.0);
  float clear_ = 1.0, reach = 0.0, all_ = 0.0;
  vec3 shadow = u_shadow;
  for (int i = 0; i < 40; i++) {
    vec3 q = ray * at;
    float d = cloudAt(q, true);
    if (d > 0.01) {
      float thick = 0.0;
      for (int j = 0; j < 2; j++) thick += 1.5 * cloudAt(q + toward * (0.1 + 0.15 * float(j)), false);
      float light = exp(-thick * 1.1) * 0.75 + exp(-thick * 0.3) * 0.35;
      vec3 one = mix(shadow * (0.55 + 0.6 * clamp(q.y - 1.0, 0.0, 1.0)), u_lightColor * phase, clamp(light, 0.0, 1.0));
      float stop_ = 1.0 - exp(-d * min(len, 0.35) * u_density * 20.0);
      sum += one * stop_ * clear_;
      reach += at * stop_ * clear_; all_ += stop_ * clear_;
      clear_ *= 1.0 - stop_;
      if (clear_ < 0.02) break;
    }
    at += len;
  }
  float cloud = 1.0 - clear_;
  // Far clouds sink into the air at the horizon.
  float air = exp(-max(reach / max(all_, 0.001) - 3.0, 0.0) * 0.14);
  back += u_lightColor * (pow(max(facing, 0.0), 1800.0) * 1.2 + pow(max(facing, 0.0), 60.0) * 0.14) * sky;
  vec3 c = back * clear_ + mix(area(vec2(p.x, line * u_res.y), 30.0) * cloud, sum, air);
  return mix(back, c, sky * mix(0.35, 1.0, air));
}`;

const filter = shaderFilter({
  name: "Volumetric Clouds",
  description: "A sky of drifting clouds with depth, lit by a sun you can move",
  shader,
  animated: true,
  shape: true,
  optionTypes: {
    where: {
      type: ENUM,
      default: "TOP",
      options: [
        { name: "Everywhere", value: "ALL" },
        {
          name: "Above the horizon",
          value: "TOP",
          desc: "In front of all that is over the horizon",
        },
        {
          name: "In the sky",
          value: "SKY",
          desc: "Only where the picture looks like sky: smooth, and bright or blue",
        },
      ],
      desc: "Where the clouds are",
    },
    cover: {
      type: RANGE,
      range: [0, 1],
      step: 0.01,
      default: 0.45,
      desc: "How much of the sky is covered",
    },
    density: {
      type: RANGE,
      range: [0.1, 2],
      step: 0.05,
      default: 1,
      desc: "How thick the clouds are",
    },
    size: { type: RANGE, range: [0.3, 4], step: 0.05, default: 1, desc: "Size of the clouds" },
    behind: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.8,
      desc: "Keeps the clouds behind what is near",
    },
    horizon: {
      type: RANGE,
      range: [0.05, 1.2],
      step: 0.01,
      default: 0.6,
      desc: "Where the sky ends, from the top to the bottom",
    },
    lightX: {
      type: RANGE,
      range: [0, 1],
      step: 0.01,
      default: 0.7,
      label: "Sun across",
      desc: "Where the sun is across",
    },
    lightY: {
      type: RANGE,
      range: [0, 1],
      step: 0.01,
      default: 0.2,
      label: "Sun down",
      desc: "Where the sun is down",
    },
    lightColor: {
      type: COLOR,
      default: [255, 244, 226],
      label: "Sunlight",
      desc: "Color of the sunlight",
    },
    shadow: {
      type: COLOR,
      default: [128, 144, 172],
      desc: "Color of the clouds where no sun gets through",
    },
    speed: {
      type: RANGE,
      range: [0, 3],
      step: 0.1,
      default: 1,
      desc: "How fast the clouds drift",
      rate: true,
    },
    surface: { ...SURFACE_OPTION, default: SURFACE.SHAPE },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
