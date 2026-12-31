import { BOOL, COLOR, ENUM, RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
/** Noise with as many dark as bright places, so that each tone covers its share of the paper. */
float even(float v) { return smoothstep(0.12, 0.88, v); }
/** The share of the paper that a plate leaves inked at p, with what the process does to it. */
float plate(vec2 p, float tone, float way) {
  int kind = int(u_process + 0.5);
  float s = max(1.0, u_grain);
  if (kind == 0) {
    // Photogravure: fine dust of random grains, in ink that also gets thicker with the tone.
    float dust = even(0.6 * noise(p / s * 1.7 + way) + 0.4 * noise(p / s * 3.9 + 31.0 + way));
    float grain = smoothstep(dust - 0.45, dust + 0.45, tone);
    return mix(tone, grain, 0.55) * smoothstep(0.0, 0.06, tone);
  }
  if (kind == 1) {
    // Rotogravure: cells of one size and unlike depth, between walls that stay clean.
    vec2 q = turn(0.785 + way * 0.3) * p / (s * 2.0);
    vec2 cell = abs(fract(q) - 0.5);
    float wall = smoothstep(0.5, 0.5 - 0.5 / s, max(cell.x, cell.y) + 0.1 * (1.0 - tone));
    // In the darkest tones the ink runs over the walls.
    float over = smoothstep(0.55, 0.95, tone);
    // A cell holds more ink, to make up for the wall around it.
    return min(1.0, tone * mix(1.9, 1.0, over)) * mix(wall, 1.0, over) * smoothstep(0.0, 0.05, tone);
  }
  if (kind == 2) {
    // Collotype: gelatin that wrinkled as it dried, with white worms in the middle tones.
    vec2 q = p / s * 0.75 + (vec2(noise(p / s * 0.8 + way), noise(p / s * 0.8 + 50.0)) - 0.5) * 2.4;
    float ridge = abs(noise(q) - 0.5) * 2.0;
    float worm = smoothstep(0.0, 0.42, ridge);
    float middle = 4.0 * tone * (1.0 - tone);
    return clamp(tone + (worm - 0.62) * 0.55 * middle, 0.0, 1.0);
  }
  if (kind == 3) {
    // Lithograph: a greasy crayon catches only the tops of the grained stone.
    float stone = even(0.65 * noise(p / s * 1.3 + way) + 0.35 * noise(p / s * 2.9 + 17.0));
    float stroke = 0.5 + 0.5 * sin(dot(p, vec2(0.5, 0.86)) / s * 0.8 + 4.0 * noise(p / s * 0.12 + way));
    float held = mix(stone, stroke, 0.18);
    return smoothstep(held - 0.2, held + 0.2, tone * 1.04 - 0.02);
  }
  // Aquatint: a few flat bites of the acid, each a net of ink around islands of resin.
  float bites = max(2.0, u_bites);
  float bite = clamp(floor(tone * bites + 0.35 * noise(p / s * 0.16) + 0.32) / bites, 0.0, 1.0);
  vec2 q = p / s * 0.9 + way;
  vec2 base = floor(q);
  float near = 9.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 c = base + vec2(x, y);
    near = min(near, length(c + 0.15 + 0.7 * hash2(c) - q));
  }
  float island = sqrt(max(0.0, 1.0 - bite)) * 0.62;
  return bite <= 0.0 ? 0.0 : smoothstep(island - 0.18, island + 0.18, near) * mix(0.8, 1.0, bite);
}

vec3 shade(vec2 p) {
  float margin = u_margin > 0.5 ? min(u_res.x, u_res.y) * 0.06 : 0.0;
  vec2 q = margin > 0.0 ? (p - margin) / (u_res - 2.0 * margin) * u_res : p;
  vec2 rim = min(p, u_res - p) - margin;
  float in_ = min(rim.x, rim.y);
  vec3 paper = u_paper * (1.0 + (fbm(p * 0.35) - 0.5) * 0.07 + (noise(p * vec2(0.05, 0.9)) - 0.5) * 0.02);
  vec3 c = area(q, 1.5);
  float deep = 1.0 - clamp((lum(c) - 0.5) * u_contrast + 0.5, 0.0, 1.0);
  vec3 one = mix(paper, u_ink * (0.96 + 0.08 * noise(p * 0.5)), plate(p, deep, 0.0));
  // In color, a plate for each of the three inks and a lighter one for the key.
  vec3 left = clamp((c - 0.5) * u_contrast + 0.5, 0.0, 1.0);
  float key = 1.0 - max(left.r, max(left.g, left.b));
  vec3 plates = vec3(plate(p + 0.6, 1.0 - left.r - key * 0.6, 11.0),
                     plate(p - 0.5, 1.0 - left.g - key * 0.6, 23.0),
                     plate(p, 1.0 - left.b - key * 0.6, 37.0));
  vec3 many = paper * mix(vec3(1.0), vec3(0.10, 0.62, 0.78), plates.r)
                    * mix(vec3(1.0), vec3(0.80, 0.16, 0.36), plates.g)
                    * mix(vec3(1.0), vec3(0.96, 0.84, 0.18), plates.b)
                    * mix(vec3(1.0), u_ink, plate(p, key, 0.0) * 0.8);
  vec3 print = mix(one, many, u_color);
  if (margin <= 0.0) return print;
  // The picture moves in from the edge, and with it what can be seen through.
  vec4 moved = raw(q);
  vec4 still_ = raw(p);
  // The plate is pressed into the damp paper, and leaves a step around the print.
  float inner = in_ - margin * 0.25;
  vec3 sheet = paper * (1.0 - 0.13 * exp(-abs(in_) * 0.7) + 0.05 * exp(-abs(in_ - 2.0) * 0.8));
  float on = clamp(inner + 0.5, 0.0, 1.0);
  seen = mix(still_.a, moved.a, on);
  return mix(sheet, print, on);
}`;

const filter = shaderFilter({
  name: "Fine Print",
  description: "Print the picture by hand from a plate or a stone, without the dots of a screen",
  shader,
  optionTypes: {
    process: {
      type: ENUM,
      default: "PHOTOGRAVURE",
      desc: "How the plate holds its ink",
      options: [
        { name: "Photogravure", value: "PHOTOGRAVURE", desc: "Random grain and deep, soft blacks" },
        {
          name: "Rotogravure",
          value: "ROTOGRAVURE",
          desc: "Tiny cells of unlike depth between clean walls, as in old magazines and stamps",
        },
        {
          name: "Collotype",
          value: "COLLOTYPE",
          desc: "Wrinkled gelatin with worm-like marks in the middle tones, as in old postcards",
        },
        { name: "Lithograph", value: "LITHOGRAPH", desc: "Crayon on grained stone" },
        { name: "Aquatint", value: "AQUATINT", desc: "A few flat tones bitten by acid" },
      ],
    },
    grain: {
      type: RANGE,
      range: [1, 8],
      step: 0.25,
      default: 2,
      desc: "Size of the grain or the cells in pixels",
    },
    contrast: { type: RANGE, range: [0.5, 2], step: 0.05, default: 1.15, desc: "Contrast" },
    bites: {
      type: RANGE,
      range: [2, 8],
      step: 1,
      default: 4,
      label: "Tones",
      visibleWhen: (options) => options.process === "AQUATINT",
      desc: "How many times the plate went into the acid",
    },
    color: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0,
      desc: "From one ink to a plate for each color",
    },
    ink: {
      type: COLOR,
      label: "Ink color",
      default: [34, 27, 24],
      desc: "Color of the ink, or of the darkest plate",
    },
    paper: { type: COLOR, default: [240, 232, 214], desc: "Color of the paper" },
    margin: {
      type: BOOL,
      default: false,
      label: "Plate mark",
      desc: "Leave a margin with the mark that the plate pressed into the paper",
    },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
