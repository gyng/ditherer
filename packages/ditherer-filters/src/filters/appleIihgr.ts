import { ENUM, RANGE } from "../constants/controlTypes";
import { fragmentFilter } from "../utils/fragmentFilter";
import { defineFilter, type FilterOptionValues } from "./types";

const PHASE_AUTO = "AUTO";
const PHASE_PURPLE_GREEN = "PURPLE_GREEN";
const PHASE_BLUE_ORANGE = "BLUE_ORANGE";
const MONITOR_COLOR = "COLOR";
const MONITOR_GREEN = "GREEN";
const MONITOR_MONO = "MONO";

export const optionTypes = {
  threshold: {
    type: RANGE,
    range: [0, 1],
    step: 0.01,
    default: 0.5,
    desc: "How bright the picture must be to light the dots. Lower is brighter",
  },
  dither: {
    type: RANGE,
    range: [0, 1],
    step: 0.01,
    default: 0.42,
    desc: "How strongly a pattern of dots mixes the six colors into shades between them",
  },
  phase: {
    type: ENUM,
    options: [
      { name: "Automatic per 7-dot byte", value: PHASE_AUTO },
      { name: "Purple / green", value: PHASE_PURPLE_GREEN },
      { name: "Blue / orange", value: PHASE_BLUE_ORANGE },
    ],
    default: PHASE_AUTO,
    desc: "Each group of seven dots has either purple and green or blue and orange, next to black and white",
  },
  monitor: {
    type: ENUM,
    options: [
      { name: "NTSC color", value: MONITOR_COLOR },
      { name: "Apple green monitor", value: MONITOR_GREEN },
      { name: "Monochrome", value: MONITOR_MONO },
    ],
    default: MONITOR_COLOR,
    desc: "Only a color set turns the pattern of dots into colors",
  },
  colorBleed: {
    type: RANGE,
    range: [0, 0.5],
    step: 0.01,
    default: 0.08,
    desc: "How far colors run into their neighbors along a line",
  },
};

export const defaults = {
  threshold: optionTypes.threshold.default,
  dither: optionTypes.dither.default,
  phase: optionTypes.phase.default,
  monitor: optionTypes.monitor.default,
  colorBleed: optionTypes.colorBleed.default,
};

type AppleHgrOptions = FilterOptionValues & Partial<typeof defaults>;

const FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_source;
uniform vec2 u_res;
uniform float u_threshold;
uniform float u_dither;
uniform int u_phaseMode;
uniform int u_monitor;
uniform float u_bleed;

// A line is 280 dots in 40 bytes of 7. The set sees them as 560 samples, four for each cycle of
// the NTSC color carrier. Alternate dots therefore make a solid color and neighbors make white.
// Bit 7 of a byte delays its dots by one sample, which turns purple and green into blue and orange.
vec3 toRgb(float y, vec2 iq) {
  return clamp(vec3(y + 0.956 * iq.x + 0.621 * iq.y, y - 0.272 * iq.x - 0.647 * iq.y,
    y - 1.106 * iq.x + 1.703 * iq.y), vec3(0.0), vec3(1.0));
}
// The color of a run of the first or the second dot of each pair.
vec3 dotColor(float delayed, float second) {
  float turn = second > 0.5 ? -0.5 : 0.5;
  return toRgb(0.5, delayed > 0.5 ? vec2(-turn, 0.0) : vec2(0.0, turn));
}

vec3 sourceAt(float x, float y) {
  float sx = (clamp(x, 0.0, 279.0) + 0.5) / 280.0;
  float top = clamp(y, 0.0, 191.0);
  return (texture(u_source, vec2(sx, 1.0 - (top + 0.25) / 192.0)).rgb
    + texture(u_source, vec2(sx, 1.0 - (top + 0.75) / 192.0)).rgb) * 0.5;
}

float bayer(float x, float y) {
  int bx = int(mod(x, 4.0));
  int by = int(mod(y, 4.0));
  const float BAYER[16] = float[16](
    0.0, 8.0, 2.0, 10.0,
    12.0, 4.0, 14.0, 6.0,
    3.0, 11.0, 1.0, 9.0,
    15.0, 7.0, 13.0, 5.0
  );
  return (BAYER[by * 4 + bx] + 0.5) / 16.0 - 0.5;
}

// The best way to set the two dots of a cell: which dots are on, and how far that is from the picture.
vec3 cellBits(float cell, float y, float delayed) {
  vec3 left = sourceAt(cell * 2.0, y);
  vec3 right = sourceAt(cell * 2.0 + 1.0, y);
  vec3 first = dotColor(delayed, 0.0);
  vec3 second = dotColor(delayed, 1.0);
  vec3 wanted = (left + right) * 0.5 + 0.5 - u_threshold
    + bayer(cell, y) * u_dither
    + (first - second) * bayer(cell + 1.0, y + 2.0) * u_dither;
  vec2 light = vec2(dot(left, vec3(0.299, 0.587, 0.114)), dot(right, vec3(0.299, 0.587, 0.114)));
  vec3 best = vec3(0.0, 0.0, 1000.0);
  for (int k = 0; k < 4; k++) {
    vec2 bits = vec2(k == 1 || k == 3 ? 1.0 : 0.0, k >= 2 ? 1.0 : 0.0);
    vec3 shown = k == 0 ? vec3(0.0) : k == 1 ? first : k == 2 ? second : vec3(1.0);
    vec3 miss = wanted - shown;
    vec2 place = light - bits;
    float error = dot(miss, miss) + dot(place, place) * 0.25;
    if (error < best.z) best = vec3(bits, error);
  }
  return best;
}

float delayOf(float byteIndex, float y) {
  if (u_phaseMode == 1) return 0.0;
  if (u_phaseMode == 2) return 1.0;
  float plain = 0.0;
  float late = 0.0;
  for (int k = 0; k < 4; k++) {
    float cell = floor(byteIndex * 3.5) + float(k);
    plain += cellBits(cell, y, 0.0).z;
    late += cellBits(cell, y, 1.0).z;
  }
  return late < plain ? 1.0 : 0.0;
}

void main() {
  float jsY = u_res.y - 1.0 - floor(v_uv.y * u_res.y);
  float place = floor((floor(v_uv.x * u_res.x) + 0.5) * 560.0 / u_res.x);
  float y = floor((jsY + 0.5) * 192.0 / u_res.y);
  float firstByte = floor((place - 4.0) / 14.0) - 1.0;
  vec3 delays = vec3(delayOf(firstByte, y), delayOf(firstByte + 1.0, y), delayOf(firstByte + 2.0, y));
  float cached = -100.0;
  vec3 bits = vec3(0.0);
  float raw = 0.0;
  float luma = 0.0;
  vec2 chroma = vec2(0.0);
  vec2 wide = vec2(0.0);
  for (int k = -4; k <= 4; k++) {
    float at = place + float(k);
    float byteIndex = floor(at / 14.0);
    float slot = byteIndex - firstByte;
    float late = slot < 0.5 ? delays.x : slot < 1.5 ? delays.y : delays.z;
    float dotIndex = floor((at - late) * 0.5);
    float cell = floor(dotIndex * 0.5);
    if (cell != cached) {
      cached = cell;
      float owner = floor(cell * 2.0 / 7.0) - firstByte;
      bits = cellBits(cell, y, owner < 0.5 ? delays.x : owner < 1.5 ? delays.y : delays.z);
    }
    float level = dotIndex < 0.0 || dotIndex > 279.0 ? 0.0 : dotIndex - cell * 2.0 < 0.5 ? bits.x : bits.y;
    float angle = (at + 0.5) * 1.5707963;
    vec2 carrier = vec2(cos(angle), sin(angle)) * level;
    float away = abs(float(k));
    float narrow = away < 1.5 ? 0.25 : away < 2.5 ? 0.125 : 0.0;
    luma += level * narrow;
    chroma += carrier * narrow;
    wide += carrier * (away < 3.5 ? 0.125 : 0.0625);
    if (k == 0) raw = level;
  }
  vec3 rgb = toRgb(luma, mix(chroma, wide, u_bleed * 2.0) * 1.4142136);
  // A monochrome monitor resolves the dots themselves.
  if (u_monitor == 1) rgb = vec3(0.10, 1.0, 0.18) * raw;
  else if (u_monitor == 2) rgb = vec3(raw);
  fragColor = vec4(rgb, 1.0);
}
`;

const finiteClamp = (value: unknown, fallback: number, low: number, high: number): number => {
  const number = Number(value);
  return Math.max(low, Math.min(high, Number.isFinite(number) ? number : fallback));
};

const appleIihgr = fragmentFilter<AppleHgrOptions>({
  name: "Apple II HGR",
  key: "apple-ii-hgr:v2",
  source: FS,
  defaults,
  uniforms: (options) => {
    const phase =
      options.phase === PHASE_PURPLE_GREEN ? 1 : options.phase === PHASE_BLUE_ORANGE ? 2 : 0;
    const monitor =
      options.monitor === MONITOR_GREEN ? 1 : options.monitor === MONITOR_MONO ? 2 : 0;

    return {
      u_threshold: finiteClamp(options.threshold, defaults.threshold, 0, 1),
      u_dither: finiteClamp(options.dither, defaults.dither, 0, 1),
      u_phaseMode: phase,
      u_monitor: monitor,
      u_bleed: finiteClamp(options.colorBleed, defaults.colorBleed, 0, 0.5),
    };
  },
  details: () => "280x192 seven-dot bytes + NTSC half-dot phase",
});

export default defineFilter({
  name: "Apple II HGR",
  func: appleIihgr,
  optionTypes,
  defaults,
  options: defaults,
  description:
    "Apple II high-resolution graphics: 280×192 dots that a color set shows as six colors, one pair for each group of seven dots",
  requiresGL: true,
});
