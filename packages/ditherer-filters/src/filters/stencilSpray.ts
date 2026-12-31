import { COLOR, ENUM, RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
float tone(vec2 p, float r) {
  float sum = lum(src(p));
  for (int i = 0; i < 8; i++) {
    float a = float(i) * PI / 4.0;
    sum += lum(src(p + r * vec2(cos(a), sin(a)))) + lum(src(p + r * 0.5 * vec2(cos(a + 0.4), sin(a + 0.4))));
  }
  return sum / 17.0;
}
vec3 wall(vec2 p) {
  float grain = fbm(p * 0.35) * 0.5 + fbm(p * 0.03 + 9.0) * 0.5;
  vec3 c = vec3(0.74, 0.72, 0.69) * (0.8 + 0.35 * grain);
  if (u_wall > 0.5) {
    float row = floor(p.y / 26.0);
    vec2 f = vec2(fract(p.x / 62.0 + 0.5 * mod(row, 2.0)) * 62.0, fract(p.y / 26.0) * 26.0);
    vec2 cell = vec2(floor(p.x / 62.0 + 0.5 * mod(row, 2.0)), row);
    float joint = smoothstep(1.0, 3.0, min(min(f.x, 62.0 - f.x), min(f.y, 26.0 - f.y)) + noise(p * 0.3) * 1.5);
    vec3 brick = mix(vec3(0.6, 0.33, 0.25), vec3(0.72, 0.42, 0.31), hash(cell)) * (0.75 + 0.45 * grain);
    c = mix(vec3(0.68, 0.65, 0.6) * (0.8 + 0.3 * grain), brick, joint);
  }
  return c;
}
vec3 shade(vec2 p) {
  vec3 c = wall(p);
  float rough = (fbm(p * 0.25) - 0.5) * 0.03;
  for (int k = 0; k < 3; k++) {
    // Light paint first, the darkest stencil last.
    float at = k == 0 ? 1.1 : k == 1 ? 0.47 : 0.27;
    at = k == 0 ? u_light * 1.02 : at * (0.6 + 0.8 * u_dark);
    vec3 paint = k == 0 ? u_first : k == 1 ? u_second : u_third;
    vec2 q = p + (hash2(vec2(float(k), 4.0)) - 0.5) * u_shift * 2.0;
    float l = tone(q, u_cut) + rough;
    float soft = tone(q, 20.0);
    float cover = k == 0 ? smoothstep(at - 0.015, at + 0.015, l) : 1.0 - smoothstep(at - 0.015, at + 0.015, l);
    float mist = k == 0 ? smoothstep(at - 0.12, at + 0.06, soft) : 1.0 - smoothstep(at - 0.06, at + 0.12, soft);
    cover = max(cover * (0.9 + 0.1 * fbm(p * 0.5)), mist * u_mist * step(hash(floor(p) + float(k) * 71.0), mist * mist * 0.3));
    if (k > 0 && u_drips > 0.0) {
      // Where the paint is thick it runs down the wall.
      float lane = floor(p.x / 9.0);
      vec2 chance = hash2(vec2(lane, float(k) + 3.0));
      if (chance.x < u_drips * 0.3) {
        float x = abs(fract(p.x / 9.0) - 0.5) * 9.0, reach = 20.0 + 80.0 * chance.y;
        for (int i = 1; i <= 24; i++) {
          float up = reach * float(i) / 24.0;
          float over = 1.0 - smoothstep(at - 0.06, at - 0.03, lum(area(vec2((lane + 0.5) * 9.0, p.y - up), u_cut * 2.0)));
          cover = max(cover, over * inside(x - 1.7 + 0.7 * float(i) / 24.0));
        }
      }
    }
    c = mix(c, paint * (0.93 + 0.1 * noise(p * 0.7)), clamp(cover, 0.0, 1.0));
  }
  return c;
}`;

const filter = shaderFilter({
  name: "Stencil Spray",
  description: "Spray the picture on a wall through cut stencils, with mist and drips",
  shader,

  optionTypes: {
    first: {
      type: COLOR,
      default: [244, 238, 224],
      label: "Light paint",
      desc: "Paint of the lightest stencil",
    },
    second: {
      type: COLOR,
      default: [214, 54, 44],
      label: "Middle paint",
      desc: "Paint of the middle stencil",
    },
    third: {
      type: COLOR,
      default: [24, 24, 28],
      label: "Dark paint",
      desc: "Paint of the darkest stencil",
    },
    wall: {
      type: ENUM,
      default: "CONCRETE",
      options: [
        { name: "Concrete", value: "CONCRETE" },
        { name: "Bricks", value: "BRICK" },
      ],
      desc: "What it is sprayed on",
    },
    light: {
      type: RANGE,
      range: [0.3, 1],
      step: 0.01,
      default: 0.6,
      label: "Light from",
      desc: "How bright a place must be to get light paint",
    },
    dark: {
      type: RANGE,
      range: [0, 1],
      step: 0.01,
      default: 0.5,
      label: "Dark parts",
      desc: "How much gets middle and dark paint",
    },
    cut: {
      type: RANGE,
      label: "Simplify",
      range: [1, 12],
      step: 0.5,
      default: 4,
      desc: "How simply the stencils are cut",
    },
    mist: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.5,
      desc: "Fine paint that gets under the stencil",
    },
    drips: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.35,
      desc: "How many runs of paint",
    },
    shift: {
      type: RANGE,
      range: [0, 12],
      step: 0.5,
      default: 2,
      label: "Misregistration",
      desc: "How far the stencils are apart, in pixels",
    },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
