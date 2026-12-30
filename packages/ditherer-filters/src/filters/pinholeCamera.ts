import { ENUM, RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
vec3 shade(vec2 p) {
  vec2 n = (p - u_res * 0.5) / (min(u_res.x, u_res.y) * 0.5);
  // The paper follows the wall of a round box across from the hole. A place on it is an angle,
  // so upright lines stay straight and level ones bow toward the middle at the sides.
  float turnBy = 0.28 * u_bend, side_ = u_res.x / min(u_res.x, u_res.y);
  float limit = min(1.2, turnBy * side_), a0 = clamp(turnBy * n.x, -limit, limit);
  float shrink = cos(limit), rise = cos(a0);
  vec2 q = u_res * 0.5 + min(u_res.x, u_res.y) * 0.5 * shrink
    * (u_bend > 0.0 ? vec2(tan(a0) / turnBy, n.y / (rise * rise)) : n);
  vec3 c = vec3(0.0);
  for (int i = 0; i < 20; i++) {
    float a = float(i) * 2.39996, r = sqrt((float(i) + 0.5) / 20.0) * u_hole;
    // The far ends of the spectrum are spread a little wider.
    vec2 d = vec2(cos(a), sin(a)) * r;
    c += pow(vec3(src(q + d * 1.15).r, src(q + d).g, src(q + d * 0.9).b), vec3(2.2));
  }
  c /= 20.0;
  float far = dot(n, n) * 0.55 * u_edge;
  float fall = 1.0 / pow(1.0 + far, 2.0);
  c *= mix(1.0, fall, step(0.001, u_edge)) * 1.25;
  float side = p.x / u_res.x, streak = fbm(vec2(p.y / u_res.y * 3.0 + u_seed * 7.0, side * 1.3 + u_seed));
  float leak = exp(-abs(side - (hash(vec2(u_seed, 1.0)) > 0.5 ? 1.0 : 0.0)) * 5.0) * smoothstep(0.35, 0.75, streak);
  leak += 0.7 * exp(-length((p / u_res - hash2(vec2(u_seed, 3.0)) * vec2(1.0, 0.25)) * vec2(2.0, 5.0)) * 3.0);
  c += u_leak * leak * vec3(1.3, 0.42, 0.1);
  c += (hash(p + 0.5) - 0.5) * 0.05 * u_grain * sqrt(max(c, 0.0));
  c = pow(max(c, 0.0), vec3(1.0 / 2.2));
  // Photo paper sees blue and green, but no red.
  float l = dot(pow(c, vec3(2.2)), vec3(0.03, 0.32, 0.65));
  l = pow(l, 1.0 / 2.2);
  if (u_paper > 0.5 && u_paper < 1.5) c = mix(vec3(0.1, 0.075, 0.06), vec3(0.96, 0.92, 0.83), smoothstep(0.04, 0.9, l));
  if (u_paper > 1.5) c = mix(vec3(0.93, 0.93, 0.9), vec3(0.09, 0.09, 0.1), smoothstep(0.02, 0.88, l));
  return c;
}`;

const filter = shaderFilter({
  name: "Pinhole Camera",
  description: "A photo from a box with a hole: evenly soft, dark at the edges, with leaked light",
  shader,

  optionTypes: {
    hole: {
      type: RANGE,
      range: [0.5, 14],
      step: 0.5,
      default: 3.5,
      desc: "Size of the hole: larger is softer",
    },
    edge: {
      type: RANGE,
      range: [0, 3],
      step: 0.05,
      default: 1,
      label: "Dark edges",
      desc: "How dark the edges get",
    },
    bend: {
      type: RANGE,
      range: [0, 2],
      step: 0.05,
      default: 0.7,
      desc: "How round the box is that the paper lies in",
    },
    paper: {
      type: ENUM,
      default: "COLOR",
      options: [
        { name: "Color film", value: "COLOR" },
        { name: "Warm paper", value: "WARM" },
        {
          name: "Paper negative",
          value: "NEGATIVE",
          desc: "As it comes out of the box, before it is printed",
        },
      ],
      desc: "What is in the box",
    },
    leak: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.35,
      label: "Light leak",
      desc: "Light through a gap in the box",
    },
    grain: { type: RANGE, range: [0, 2], step: 0.05, default: 0.6, desc: "Grain of the film" },
    seed: { type: RANGE, range: [0, 50], step: 1, default: 3, desc: "Another place for the leak" },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
