import { ENUM, RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

// From empty to full, five by seven dots each.
const LETTERS = [
  "00000 00000 00000 00000 00000 00000 00000",
  "00000 00000 00000 00000 00000 00000 00100",
  "00000 00000 00000 01110 00000 00000 00000",
  "00001 00010 00010 00100 01000 01000 10000",
  "10000 10000 10000 10000 10000 10000 11111",
  "11111 00100 00100 00100 00100 00100 00100",
  "01111 10000 10000 10000 10000 10000 01111",
  "11111 00001 00010 00100 01000 10000 11111",
  "01110 10001 10000 01110 00001 10001 01110",
  "01110 10001 10001 11111 10001 10001 10001",
  "11111 10000 10000 11110 10000 10000 11111",
  "10001 10001 10001 10101 10101 11011 10001",
  "01110 10001 10011 10101 11001 10001 01110",
  "11110 10001 10001 11110 10001 10001 11110",
  "01110 10001 10111 10101 10111 10000 01110",
  "11111 11111 11111 11111 11111 11111 11111",
];
const rows = LETTERS.flatMap((letter) => letter.split(" ").map((row) => parseInt(row, 2)));

const shader = `
const int ROWS[${rows.length}] = int[](${rows.join(",")});
float glyph(int letter, vec2 f) {
  // Letters stand in the middle, with a margin.
  vec2 g = (f - vec2(0.16, 0.13)) / vec2(0.68, 0.74);
  if (g.x < 0.0 || g.y < 0.0 || g.x >= 1.0 || g.y >= 1.0) return 0.0;
  int x = int(g.x * 5.0), y = int(g.y * 7.0);
  return float((ROWS[letter * 7 + y] >> (4 - x)) & 1);
}
vec3 face(vec2 cell, vec2 f, float turned, vec2 size) {
  vec3 c = area((cell + 0.5) * size, size.x);
  float l = clamp((lum(c) - 0.5) * 1.15 + 0.5, 0.0, 1.0);
  int letter = int(l * 15.99);
  // Cards hang on a drum that turns one way, so they always come in the same order.
  if (turned > 0.0) letter = (letter + int(turned)) % 16;
  vec3 card = vec3(0.075, 0.075, 0.08);
  if (u_flaps > 1.5) return turned > 0.0 ? mix(c, vec3(hash(cell + turned)), 0.6) : c;
  vec3 paint = u_flaps < 0.5 ? vec3(0.95, 0.93, 0.86)
             : clamp(c / max(max(c.r, max(c.g, c.b)), 0.08), 0.0, 1.0);
  return mix(card, paint, glyph(letter, f));
}
vec3 shade(vec2 p) {
  vec2 size = vec2(u_size, u_size * 1.5);
  // Interpolation noise at the moving lip can show the opposite card.
  vec2 xy = (floor(p) + 0.5) / size;
  vec2 cell = floor(xy), f = fract(xy);
  // A drum only turns forward. To show a card again, it turns past all the others.
  float clock = u_time * 1.6 + hash(cell + 1.0) * 40.0;
  float turning = step(1.0 - u_flips, hash(cell + floor(clock / 4.0) * 3.7));
  float at = mod(clock, 4.0) * 10.0;
  float n = floor(at), swing = fract(at);
  float last = 16.0;
  bool isTurning = turning > 0.5 && n < last;
  float now = isTurning && n > 0.0 ? n : 0.0;
  float next = isTurning && n + 1.0 < last ? n + 1.0 : 0.0;
  bool isTop = f.y < 0.5;
  vec3 c = face(cell, f, isTurning && isTop ? next : now, size);
  float light = isTop ? 1.0 : 0.88;
  if (isTurning) {
    // The flap falls from the top half over the bottom half.
    float open = cos(swing * PI), reach = abs(open) * 0.5;
    if (open > 0.0 && isTop && f.y > 0.5 - reach) {
      c = face(cell, vec2(f.x, 0.5 - (0.5 - f.y) / max(open, 0.02)), now, size);
      light = 0.55 + 0.45 * open;
    } else if (open <= 0.0 && !isTop && f.y < 0.5 + reach) {
      c = face(cell, vec2(f.x, 0.5 + (f.y - 0.5) / max(-open, 0.02)), next, size);
      light = 0.5 - 0.42 * open;
    } else if (!isTop) light *= 0.75;
  }
  light *= 0.94 + 0.12 * hash(cell + 31.0);
  vec2 d = (abs(f - 0.5) - 0.5) * size + max(1.0, u_size * 0.05);
  float card = inside(max(d.x, d.y));
  float split = smoothstep(0.0, 1.0, abs(f.y - 0.5) * size.y - max(0.4, u_size * 0.02));
  return mix(vec3(0.02), c * light, card * mix(0.25, 1.0, split));
}`;

const filter = shaderFilter({
  name: "Split-Flap Board",
  description: "A departures board of falling cards that show the picture in letters or colors",
  shader,
  animated: true,
  optionTypes: {
    flaps: {
      type: ENUM,
      default: "TINTED",
      options: [
        { name: "White letters", value: "LETTERS" },
        { name: "Colored letters", value: "TINTED" },
        { name: "Plain colors", value: "COLORS", desc: "Each card is painted in one color" },
      ],
      desc: "What is on the cards",
    },
    size: { type: RANGE, range: [6, 60], step: 1, default: 12, desc: "Width of a card in pixels" },
    flips: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.25,
      desc: "How many cards are turning",
    },
    speed: {
      type: RANGE,
      range: [0, 3],
      step: 0.1,
      default: 1,
      desc: "How fast they turn",
      rate: true,
    },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
