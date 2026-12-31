import { BOOL, ENUM, RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
vec3 shade(vec2 p) {
  float unit = min(u_res.x, u_res.y);
  int kind = int(u_plate + 0.5);
  // The plate itself is the picture, so a tintype or ambrotype shows the scene mirrored.
  vec2 q = u_mirror > 0.5 ? vec2(u_res.x - p.x, p.y) : p;
  seen = raw(q).a;
  vec3 scene = pow(area(q, 1.5), vec3(2.2));
  // Silver iodide sees violet and blue, a little green and next to no red.
  float drawn = dot(scene, vec3(0.03, 0.17, 0.80));
  float full = dot(scene, vec3(0.2126, 0.7152, 0.0722));
  float light = mix(full, drawn, u_blue) * exp2(u_exposure);

  // Collodion runs over the plate to one corner, and is thicker toward it.
  vec2 at = p / unit;
  vec2 far = u_res / unit - at;
  float along = dot(at, vec2(0.6, 0.8));
  float streak = noise(vec2(dot(at, vec2(0.8, -0.6)) * 26.0, along * 1.7) + u_seed * 3.1);
  float pour = 1.0 + u_flaws * ((streak - 0.5) * 0.35 + (fbm(at * 2.3 + u_seed) - 0.5) * 0.5);
  light *= pour;

  // A straight line of density against exposure, with a soft toe and shoulder.
  float stops = log2(max(light, 0.0005)) + 2.47;
  float silver = 1.0 / (1.0 + exp(-stops * 1.15 * u_contrast));

  // Dust in the film makes comets, with the tail along the pour.
  float comet = 0.0;
  vec2 cell = at * 9.0;
  vec2 base = floor(cell);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 c = base + vec2(x, y);
    float has = step(1.0 - 0.13 * u_flaws, hash(c + u_seed * 7.7));
    vec2 d = cell - (c + hash2(c + 9.0));
    float tail = dot(d, vec2(0.6, 0.8));
    float side = abs(dot(d, vec2(0.8, -0.6)));
    float head = smoothstep(0.06, 0.03, length(d));
    float trail = smoothstep(0.035, 0.0, side) * smoothstep(0.55, 0.0, tail) * step(0.0, tail) * 0.45;
    comet = max(comet, has * max(head, trail));
  }
  silver *= 1.0 - comet;

  // The film ends before the glass does, in a wavy line, and peels at the corner it was held by.
  float rim = min(min(at.x, at.y), min(far.x, far.y));
  float edge = 0.012 + 0.03 * fbm(at * 5.0 + u_seed * 1.3);
  float corner = length(vec2(far.x, at.y)) - 0.10 - 0.05 * noise(at * 9.0 + u_seed);
  float film = smoothstep(0.0, 0.007, min(rim - edge, corner));
  film = mix(1.0, film, u_edges);
  float ridge = exp(-abs(rim - edge - 0.008) * 160.0) * film * u_edges;
  silver = clamp(silver + ridge * 0.12, 0.0, 1.0) * film;

  if (kind == 2) {
    // A paper print from a glass negative: the most silver in the plate leaves white paper.
    vec3 paper = vec3(0.93, 0.88, 0.76) * (0.985 + 0.03 * noise(p * 0.7));
    float dark = pow(1.0 - silver, 1.2);
    return mix(paper, vec3(0.23, 0.12, 0.09), dark);
  }
  // The silver is gray-cream and lies on black. It never gets near the white of paper.
  vec3 ground = kind == 1 ? vec3(0.075, 0.045, 0.045) : vec3(0.055, 0.050, 0.048);
  vec3 metal = kind == 1 ? vec3(0.74, 0.71, 0.65) : vec3(0.70, 0.66, 0.59);
  return mix(ground, metal, silver) + (hash(floor(p) + u_seed) - 0.5) * 0.02;
}`;

const filter = shaderFilter({
  name: "Wet Plate",
  description:
    "Collodion photo from the 1850s on, which sees only blue light: skies go white, and red goes black",
  shader,
  optionTypes: {
    plate: {
      type: ENUM,
      label: "Kind of plate",
      default: "TINTYPE",
      desc: "What carries the picture",
      options: [
        { name: "Tintype", value: "TINTYPE", desc: "Gray silver on black iron" },
        { name: "Ambrotype", value: "AMBROTYPE", desc: "Silver on glass with dark cloth behind" },
        {
          name: "Albumen print",
          value: "ALBUMEN",
          desc: "Brown print on paper from a glass negative",
        },
      ],
    },
    exposure: { type: RANGE, range: [-3, 3], step: 0.1, default: 0.8, desc: "Exposure in stops" },
    contrast: { type: RANGE, range: [0.5, 2], step: 0.05, default: 1, desc: "Contrast" },
    blue: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 1,
      label: "Blue sensitivity",
      desc: "From how the eye sees brightness to how the plate does",
    },
    mirror: {
      type: BOOL,
      default: false,
      label: "Mirrored",
      desc: "Tintypes and ambrotypes show the scene the wrong way around",
    },
    flaws: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.45,
      desc: "Streaks from pouring the plate by hand, and comets from dust",
    },
    edges: {
      type: RANGE,
      label: "Bare edges",
      range: [0, 1],
      step: 0.05,
      default: 1,
      desc: "Bare glass at the edges",
    },
    seed: { type: RANGE, range: [0, 100], step: 1, default: 1, desc: "Another plate" },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
