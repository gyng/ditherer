import { COLOR, ENUM, RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
/** Whether a place burns. It reads the picture there only, so that small things burn too. */
float burnsAt(vec2 p) {
  if (u_from > 1.5) return smoothstep(0.0, 0.05, p.y / u_res.y - 0.97 + 0.03 * noise(vec2(p.x * 0.02, u_time)));
  if (p.y > u_res.y) return 0.0;
  float here = lum(src(p));
  if (u_from < 0.5) return smoothstep(u_threshold - 0.08, u_threshold + 0.16, here);
  float r = max(1.5, u_res.y / 200.0);
  float edge = 1.6 * length(vec2(lum(src(p + vec2(r, 0))) - here, lum(src(p + vec2(0, r))) - here));
  return smoothstep(u_threshold * 0.35, u_threshold * 0.35 + 0.3, edge);
}
/** Even noise, to hide the steps of a search. */
float ditherAt(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
/** How hot the flame is at a place. */
float flameAt(vec2 p) {
  float tall = u_height * u_res.y, t = u_time * 2.2;
  vec2 q = p / (tall * 0.42 + 8.0);
  float hot = 0.0;
  // A bed of flames needs no search for what burns.
  if (u_from > 1.5) hot = clamp(1.0 - (u_res.y - p.y) / tall * (1.0 + 0.7 * (noise(vec2(q.x * 0.8, t * 0.5)) - 0.5)), 0.0, 1.0);
  else {
    float sway = (fbm(vec2(q.x * 1.3, q.y * 0.9 + t) + 3.0) - 0.5) * tall * 0.75, start = ditherAt(p), sum = 0.0;
    for (int i = 0; i < 96; i++) {
      float up = (float(i) + start) / 96.0;
      // The higher, the farther the air has carried it to the side.
      sum += pow(burnsAt(p + vec2(sway, tall) * up) * (1.0 - up), 6.0);
    }
    // Nearly the hottest of them, but without a jump from one to the next.
    hot = min(1.0, pow(sum * 0.17, 1.0 / 6.0));
  }
  float tongues = fbm(vec2(q.x * 2.6, q.y * 1.1 + t * 1.25)) * 0.65 + noise(vec2(q.x * 7.0, q.y * 2.6 + t * 2.1)) * 0.35;
  return clamp(hot * 1.55 - tongues * (1.35 - 0.6 * hot), 0.0, 1.0);
}
vec3 glowOf(float h) {
  vec3 c = vec3(1.7 * h, 1.25 * pow(h, 2.2), 0.85 * pow(h, 5.0));
  return mix(c, u_color * lum(c) * 2.1 + pow(h, 5.0), u_tint);
}
vec3 shade(vec2 p) {
  float flame = flameAt(p);
  float heat = 0.0;
  // The light of the fire on what is around it.
  for (int i = 0; i < 48; i++) {
    float a = float(i) * 2.39996, r = u_height * u_res.y * 1.3 * sqrt((float(i) + 0.5) / 48.0);
    heat += burnsAt(p + vec2(cos(a), abs(sin(a))) * r);
  }
  heat = heat / 48.0 * (0.85 + 0.15 * noise(vec2(u_time * 5.0, 1.0)));
  vec2 shimmer = (vec2(noise(p * 0.05 + vec2(0, u_time * 4.0)), noise(p * 0.05 + vec2(9, u_time * 4.0))) - 0.5) * heat * 12.0;
  vec3 c = src(p + shimmer);
  c *= mix(1.0, 0.5, u_dark);
  c += c * glowOf(0.6) * heat * 1.6 * min(u_strength, 1.0);
  c = c * (1.0 - 0.7 * min(u_strength, 1.0) * smoothstep(0.1, 0.7, flame)) + glowOf(flame) * u_strength;
  // Sparks that the hot air carries up.
  for (int k = 0; k < 2; k++) {
    float cell = u_res.y / (13.0 + 7.0 * float(k));
    vec2 q = p / cell + vec2(sin(p.y / cell * 0.7 + u_time * 2.0) * 0.35, u_time * (2.6 + float(k)));
    vec2 id = floor(q), at = fract(q) - 0.2 - 0.6 * hash2(id + float(k) * 31.0);
    if (hash(id + 9.0) >= u_sparks * 0.6) continue;
    // They fly well above the flames.
    vec2 spot = p - at * cell;
    float near = 0.0, size = max(0.9, u_res.y / 300.0);
    for (int i = 0; i < 10; i++) {
      float up = (float(i) + 0.5) / 10.0;
      near += burnsAt(spot + vec2((noise(spot * 0.02) - 0.5) * 0.5, 1.0) * up * u_height * u_res.y * 2.4) * (1.0 - up);
    }
    float spark = exp(-dot(at, at) * cell * cell / (size * size));
    c += glowOf(0.85) * spark * clamp(near * 0.9, 0.0, 1.0) * (0.55 + 0.45 * sin(u_time * 9.0 + hash(id) * 40.0)) * min(u_strength, 1.0);
  }
  return c;
}`;

const filter = shaderFilter({
  name: "Fire",
  description:
    "Sets the picture on fire, with flames that rise from what is bright, from the outlines or from the ground",
  shader,
  animated: true,
  optionTypes: {
    from: {
      type: ENUM,
      default: "BRIGHT",
      options: [
        {
          name: "Bright things",
          value: "BRIGHT",
          desc: "What is brighter than the threshold burns",
        },
        { name: "Outlines", value: "EDGES", desc: "The edges in the picture burn" },
        { name: "The ground", value: "GROUND", desc: "Flames along the bottom" },
      ],
      label: "Burning",
      desc: "What burns",
    },
    threshold: {
      type: RANGE,
      range: [0.05, 1],
      step: 0.01,
      default: 0.7,
      desc: "How bright or how sharp a thing must be to burn. The ground always burns",
    },
    height: {
      type: RANGE,
      range: [0.03, 0.8],
      step: 0.01,
      default: 0.22,
      label: "Flame height",
      desc: "How high the flames reach, as a part of the picture",
    },
    strength: {
      type: RANGE,
      range: [0, 2],
      step: 0.05,
      default: 1,
      desc: "How bright the flames are",
    },
    sparks: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.5,
      desc: "How many sparks fly up",
    },
    dark: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.5,
      label: "Darkness",
      desc: "Darkens the picture, so that the fire lights it",
    },
    color: {
      type: COLOR,
      default: [60, 120, 255],
      desc: "Color of the flames, as far as the tint goes",
    },
    tint: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0,
      desc: "How much of that color the flames take on",
    },
    speed: {
      type: RANGE,
      range: [0, 3],
      step: 0.1,
      default: 1,
      desc: "How fast it burns",
      rate: true,
    },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
