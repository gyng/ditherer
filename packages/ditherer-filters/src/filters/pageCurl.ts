import { COLOR, ENUM, RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
bool onPage(vec2 p) { return p.x >= 0.0 && p.y >= 0.0 && p.x <= u_res.x && p.y <= u_res.y; }
vec3 below(vec2 p, float shadow) {
  seen = 1.0;
  vec3 c = u_under * (0.94 + 0.08 * noise(p * 0.4));
  return c * (1.0 - 0.6 * shadow);
}
vec3 shade(vec2 p) {
  // The page rolls over a cylinder, along a line that comes in from the corner.
  vec2 corner = vec2(u_corner < 1.5 ? 1.0 : 0.0, mod(u_corner, 2.0) < 0.5 ? 1.0 : 0.0);
  vec2 out_ = normalize(mix(vec2(1.0, 0.0), vec2(0.0, 1.0), 0.22 + 0.4 * u_tilt) * (corner * 2.0 - 1.0));
  vec2 from = corner * u_res;
  float reach = abs(dot(u_res, abs(out_)));
  float breathe = 0.02 * sin(u_time * 1.7);
  float line = -reach * clamp(u_amount + breathe * step(0.001, u_time), 0.0, 1.0);
  float r = clamp(u_radius, 1.0, max(1.0, 0.15 * min(u_res.x, u_res.y)));
  float d = dot(p - from, out_) - line; // beyond zero the page has left the ground
  if (d > r) return below(p, exp(-(d - r) / (r * 0.8)) * 0.9);
  vec3 c;
  if (d > 0.0) {
    float a = asin(clamp(d / r, 0.0, 1.0));
    // First the far side of the roll, which is on top, then the near one.
    vec2 back = p + out_ * ((PI - a) * r - d);
    if (onPage(back)) {
      seen = raw(back).a;
      vec3 paper = mix(vec3(0.93, 0.92, 0.89), src(back), u_through);
      return paper * (0.62 + 0.42 * cos(a - 0.5)) ;
    }
    vec2 front = p + out_ * (a * r - d);
    seen = onPage(front) ? raw(front).a : 1.0;
    if (onPage(front)) return src(front) * (0.5 + 0.5 * cos(a)) ;
    return below(p, 0.8 * exp(-d / r));
  }
  vec2 over = p + out_ * (PI * r - d * 2.0);
  if (onPage(over)) {
    seen = raw(over).a;
    vec3 paper = mix(vec3(0.93, 0.92, 0.89), src(over), u_through);
    return paper * (0.9 + 0.1 * smoothstep(-r, 0.0, d));
  }
  c = src(p);
  // The flap throws a shadow on the page next to it.
  vec2 most = max(-over, over - u_res);
  float gap = length(max(most, 0.0));
  float shade_ = exp(-gap / (r * 0.45));
  return c * (1.0 - 0.45 * shade_);
}`;

const filter = shaderFilter({
  name: "Page Curl",
  description: "Peel the picture off from a corner like the page of a book",
  shader,
  animated: true,
  optionTypes: {
    amount: {
      type: RANGE,
      range: [0, 1],
      step: 0.01,
      default: 0.32,
      desc: "How far it is peeled off",
    },
    corner: {
      type: ENUM,
      default: "BR",
      options: [
        { name: "Bottom right", value: "BR" },
        { name: "Top right", value: "TR" },
        { name: "Bottom left", value: "BL" },
        { name: "Top left", value: "TL" },
      ],
      desc: "Where it starts",
    },
    radius: {
      type: RANGE,
      range: [5, 200],
      step: 1,
      default: 46,
      desc: "Radius of the roll in pixels",
    },
    tilt: { type: RANGE, range: [0, 1], step: 0.05, default: 0.5, desc: "Direction of the fold" },
    through: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.15,
      label: "Show-through",
      desc: "How thin the paper is",
    },
    under: {
      type: COLOR,
      default: [58, 52, 48],
      label: "Beneath",
      desc: "Color of what is under the page",
    },
    speed: {
      type: RANGE,
      range: [0, 3],
      step: 0.1,
      default: 0,
      desc: "Let the page breathe",
      rate: true,
    },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
