import { RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
vec2 cmul(vec2 a, vec2 b) { return vec2(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x); }
vec3 shade(vec2 p) {
  vec2 mid = u_res * vec2(u_x, u_y), half_ = u_res * 0.5;
  vec2 z = (p - mid) / half_;
  z.x *= u_res.x / u_res.y;
  // The angle has no defined value right at the vanishing point.
  if (z == vec2(0.0)) z.x = 1e-5;
  float period = log(u_shrink);
  // In the logarithm of the plane the copies are rows. Tilted, a turn leads into the next copy.
  vec2 w = vec2(log(max(length(z), 1e-5)), atan(z.y, z.x));
  float twist = u_twist * period / (2.0 * PI);
  w = cmul(w, vec2(1.0, -twist));
  // One period further the picture is the same again.
  w.x -= fract(u_time * 0.25) * period;
  vec2 q = exp(w.x) * vec2(cos(w.y), sin(w.y));
  q.x /= u_res.x / u_res.y;
  // The copies are frames of the picture, so the step is decided by its border, not by a circle.
  for (int i = 0; i < 24; i++) {
    vec2 at = mid + q * half_;
    vec2 most = max(-at, at - u_res);
    if (max(most.x, most.y) <= 0.0) break;
    q /= u_shrink;
  }
  for (int i = 0; i < 24; i++) {
    vec2 at = mid + q * u_shrink * half_;
    vec2 most = max(-at, at - u_res);
    if (max(most.x, most.y) > 0.0) break;
    q *= u_shrink;
  }
  vec2 at = mid + q * half_;
  vec2 rim = min(at, u_res - at);
  float edge = min(rim.x, rim.y);
  vec3 c = src(at);
  seen = raw(at).a;
  return c * mix(1.0, smoothstep(u_frame * 0.5 - 1.0, u_frame * 0.5 + 1.0, edge), step(0.5, u_frame));
}`;

const filter = shaderFilter({
  name: "Print Gallery",
  description:
    "The picture within itself without end, turned so that one round leads into the next copy",
  shader,
  animated: true,
  optionTypes: {
    shrink: {
      type: RANGE,
      range: [1.5, 20],
      step: 0.1,
      default: 4,
      label: "Size of the copy",
      desc: "How many times smaller each copy is",
    },
    twist: {
      type: RANGE,
      range: [-2, 2],
      step: 1,
      default: 1,
      desc: "How many copies further one round leads. At 0 they sit straight in each other",
    },
    x: {
      type: RANGE,
      range: [0.1, 0.9],
      step: 0.01,
      default: 0.5,
      label: "Middle across",
      desc: "Vanishing point",
    },
    y: {
      type: RANGE,
      range: [0.1, 0.9],
      step: 0.01,
      default: 0.5,
      label: "Middle down",
      desc: "Vanishing point",
    },
    frame: {
      type: RANGE,
      range: [0, 40],
      step: 1,
      default: 8,
      desc: "Dark frame around each copy",
    },
    speed: {
      type: RANGE,
      range: [-3, 3],
      step: 0.1,
      default: 0.5,
      desc: "How fast it zooms in",
      rate: true,
    },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
