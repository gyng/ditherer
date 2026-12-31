import { COLOR, RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
vec3 shade(vec2 p) {
  float s = u_size;
  // Whole blocks of traces run the same way and turn by an eighth.
  vec2 block = floor(p / (s * 7.0) );
  float way = floor(hash(block + 2.0) * 4.0) * PI / 4.0;
  vec2 q = turn(way) * p / s;
  float lane = floor(q.y), across = abs(fract(q.y) - 0.5);
  vec2 spot = floor(p / s);
  float l = lum(area(p, s * 1.4));
  l = clamp((l - 0.5) * 1.5 + 0.44, 0.0, 1.0);
  float width = 0.03 + 0.45 * l;
  float gap = step(hash(vec2(lane, floor(q.x / 9.0) + block.x * 7.0)), 0.96);
  float copper = clamp((width - across) * s + 0.5, 0.0, 1.0) * gap * step(0.06, l);
  vec3 board = u_mask * (0.42 + 0.06 * noise(p * 1.3));
  vec3 trace = mix(u_mask * 1.35 + 0.05, vec3(0.86, 0.62, 0.3), 0.3 + 0.6 * u_bare);
  float bevel = clamp((fract(q.y) - 0.5) / max(width, 0.05), -1.0, 1.0);
  vec3 c = mix(board, trace * (1.0 - 0.18 * bevel), copper);
  // Pads with a hole sit where it is bright.
  vec2 g = p / (s * 2.0), pad = floor(g);
  float want = lum(area((pad + 0.5) * s * 2.0, s * 2.0));
  if (hash(pad + 5.0) < u_pads * 0.5 * smoothstep(0.25, 0.75, want)) {
    float r = length(fract(g) - 0.5) * s * 2.0, big = s * (0.42 + 0.34 * want);
    float shine = 0.75 + 0.4 * noise(p * 0.7) - 0.25 * (fract(g).y - 0.5);
    c = mix(c, board, inside(r - big - s * 0.22));
    c = mix(c, vec3(0.93, 0.8, 0.5) * shine, inside(r - big));
    c = mix(c, vec3(0.03), inside(r - big * 0.42));
  }
  // The darkest places carry chips.
  vec2 h = p / (s * 7.0), chip = floor(h), f = (fract(h) - 0.5) * s * 7.0;
  float dark = 1.0 - lum(area((chip + 0.5) * s * 7.0, s * 6.0));
  if (hash(chip + 17.0) < u_chips * smoothstep(0.62, 0.9, dark)) {
    vec2 half_ = s * vec2(2.7, 1.7);
    vec2 e = abs(f) - half_;
    float legs = step(abs(fract(f.x / s) - 0.5), 0.24) * inside(abs(abs(f.y) - half_.y - s * 0.4) - s * 0.45) * step(abs(f.x), half_.x);
    c = mix(c, vec3(0.78, 0.78, 0.8), legs);
    float body = inside(max(e.x, e.y));
    vec3 case_ = vec3(0.075, 0.075, 0.08) * (1.0 + 0.5 * smoothstep(half_.y, -half_.y, f.y)) * (0.9 + 0.2 * hash(floor(p)));
    case_ = mix(case_, vec3(0.16), inside(length(f - vec2(-half_.x + s * 0.6, half_.y - s * 0.6)) - s * 0.25));
    float text = step(0.42, hash(floor(f / (s * 0.16)) + chip)) * step(abs(f.y), s * 0.35) * step(abs(f.x), s * 1.6) * step(fract(f.x / s * 1.4), 0.7);
    c = mix(c, mix(case_, vec3(0.62), text * 0.6), body);
  }
  return mix(c, c * (0.3 + 1.6 * area(p, s * 2.0)), u_color);
}`;

const filter = shaderFilter({
  name: "Circuit Board",
  description: "Etch the picture in copper traces, pads and chips on a circuit board",
  shader,

  optionTypes: {
    size: {
      type: RANGE,
      range: [3, 24],
      step: 0.5,
      default: 6,
      desc: "Distance between the traces in pixels",
    },
    mask: { type: COLOR, default: [22, 112, 62], label: "Lacquer", desc: "Lacquer of the board" },
    bare: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.7,
      label: "Copper",
      desc: "How much copper shows through",
    },
    pads: {
      type: RANGE,
      label: "Solder pads",
      range: [0, 1],
      step: 0.05,
      default: 0.4,
      desc: "Round pads where it is bright",
    },
    chips: { type: RANGE, range: [0, 1], step: 0.05, default: 0.5, desc: "Chips where it is dark" },
    color: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.45,
      label: "Picture color",
      desc: "Tint with the colors of the picture",
    },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
