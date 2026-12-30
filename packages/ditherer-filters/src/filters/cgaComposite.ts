import { ENUM, RANGE } from "../constants/controlTypes";
import { fragmentFilter } from "../utils/fragmentFilter";
import { defineFilter, type FilterOptionValues } from "./types";

const MODE_COMPOSITE = "COMPOSITE";
const MODE_PALETTE_0 = "PALETTE_0";
const MODE_PALETTE_1 = "PALETTE_1";
const MODE_RGBI = "RGBI";

export const optionTypes = {
  mode: {
    type: ENUM,
    options: [
      { name: "Composite artifact color", value: MODE_COMPOSITE },
      { name: "320×200 cyan / magenta / gray", value: MODE_PALETTE_0 },
      { name: "320×200 green / red / brown", value: MODE_PALETTE_1 },
      { name: "RGBI 16-color", value: MODE_RGBI },
    ],
    default: MODE_COMPOSITE,
    desc: "CGA output path: phase-sensitive television composite or legal direct-drive RGBI palettes",
  },
  hue: {
    type: RANGE,
    range: [-180, 180],
    step: 1,
    default: 0,
    desc: "Composite decoder reference phase; rotates artifact colors without changing the bitstream",
  },
  saturation: {
    type: RANGE,
    range: [0, 2],
    step: 0.05,
    default: 1.15,
    desc: "NTSC chroma-demodulation gain for composite artifact colors",
  },
  monitorBandwidth: {
    type: RANGE,
    range: [0.2, 1],
    step: 0.05,
    default: 0.58,
    desc: "Sharpness of the monitor. Low values blur the dots, high ones show the color carrier as stripes",
  },
  blackLevel: {
    type: RANGE,
    range: [-0.2, 0.2],
    step: 0.01,
    default: 0,
    desc: "Composite monitor setup and brightness offset",
  },
  scanlineStrength: {
    type: RANGE,
    range: [0, 0.6],
    step: 0.02,
    default: 0.12,
    desc: "Darkening between the 200 active CGA raster rows",
  },
};

export const defaults = {
  mode: optionTypes.mode.default,
  hue: optionTypes.hue.default,
  saturation: optionTypes.saturation.default,
  monitorBandwidth: optionTypes.monitorBandwidth.default,
  blackLevel: optionTypes.blackLevel.default,
  scanlineStrength: optionTypes.scanlineStrength.default,
};

type CgaOptions = FilterOptionValues & Partial<typeof defaults>;

const FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;
uniform sampler2D u_source;
uniform vec2 u_res;
uniform int u_mode;
uniform float u_hue;
uniform float u_saturation;
uniform float u_bandwidth;
uniform float u_blackLevel;
uniform float u_scanlines;

vec3 sourceAt(float x, float y, float width) {
  return texture(u_source, vec2((clamp(x, 0.0, width - 1.0) + 0.5) / width, 1.0 - (clamp(y, 0.0, 199.0) + 0.5) / 200.0)).rgb;
}

vec3 rgbi(int index) {
  // The intensity line adds a third to all three guns. The IBM 5153 halves the green of dark yellow.
  vec3 color = vec3((index & 4) != 0 ? 2.0 : 0.0, (index & 2) != 0 ? 2.0 : 0.0, (index & 1) != 0 ? 2.0 : 0.0);
  if ((index & 8) != 0) color += vec3(1.0);
  if (index == 6) color.g = 1.0;
  return color / 3.0;
}

vec3 nearestRgbi(vec3 source) {
  vec3 best = vec3(0.0);
  float bestError = 1e10;
  for (int index = 0; index < 16; index++) {
    vec3 candidate = rgbi(index);
    float error = dot(source - candidate, source - candidate);
    if (error < bestError) { bestError = error; best = candidate; }
  }
  return best;
}

vec3 nearestFour(vec3 source, int palette) {
  vec3 colors[4];
  colors[0] = vec3(0.0);
  if (palette == 0) {
    colors[1] = rgbi(3);
    colors[2] = rgbi(5);
    colors[3] = rgbi(7);
  } else {
    colors[1] = rgbi(2);
    colors[2] = rgbi(4);
    colors[3] = rgbi(6);
  }
  vec3 best = colors[0];
  float bestError = 1e10;
  for (int index = 0; index < 4; index++) {
    float error = dot(source - colors[index], source - colors[index]);
    if (error < bestError) { bestError = error; best = colors[index]; }
  }
  return best;
}

// Where the first dot of a cell lies on the color wheel. It puts the sixteen patterns at the hues
// of a real card: 0001 dark green, 0010 blue, 0100 crimson, 1000 olive.
const float FIRST_DOT = -0.995;
vec3 yiqToRgb(float y, vec2 iq) {
  return vec3(y + 0.956 * iq.x + 0.621 * iq.y, y - 0.272 * iq.x - 0.647 * iq.y, y - 1.106 * iq.x + 1.703 * iq.y);
}

// The four dots of a cell that come closest to its color, as bits.
int encodedCell(float macroX, float y) {
  vec3 source = sourceAt(macroX, y, 160.0);
  int bestPattern = 0;
  float bestError = 1e10;
  for (int pattern = 0; pattern < 16; pattern++) {
    float b0 = (pattern & 1) != 0 ? 1.0 : 0.0;
    float b1 = (pattern & 2) != 0 ? 1.0 : 0.0;
    float b2 = (pattern & 4) != 0 ? 1.0 : 0.0;
    float b3 = (pattern & 8) != 0 ? 1.0 : 0.0;
    float yy = (b0 + b1 + b2 + b3) * 0.25;
    vec2 iq = ((b0 - b2) * vec2(cos(FIRST_DOT), sin(FIRST_DOT))
      + (b1 - b3) * vec2(-sin(FIRST_DOT), cos(FIRST_DOT))) * 0.5;
    vec3 candidate = clamp(yiqToRgb(yy, iq), vec3(0.0), vec3(1.0));
    float error = dot(source - candidate, source - candidate);
    if (error < bestError) { bestError = error; bestPattern = pattern; }
  }
  return bestPattern;
}

vec3 decodeComposite(float x, float y) {
  // The nine dots of the filter lie in three cells at most.
  float firstCell = floor((x - 4.0) / 4.0);
  int cells[3];
  for (int cell = 0; cell < 3; cell++) cells[cell] = encodedCell(firstCell + float(cell), y);
  float dots[9];
  for (int tap = 0; tap < 9; tap++) {
    float dotX = x + float(tap - 4);
    int cell = int(floor(dotX / 4.0) - firstCell);
    dots[tap] = (cells[cell] & (1 << int(mod(dotX, 4.0)))) != 0 ? 1.0 : 0.0;
  }
  float luma = 0.0;
  float weight = 0.0;
  // Four dots are one cycle of the carrier, so a filter of 4 or 8 dots removes it from the luma.
  // A wider band lets it through as fine stripes.
  float narrow = clamp(1.0 - u_bandwidth / 0.58, 0.0, 1.0);
  float wide = clamp((u_bandwidth - 0.58) / 0.42, 0.0, 1.0);
  for (int tap = -4; tap <= 4; tap++) {
    float away = abs(float(tap));
    float four = away < 1.5 ? 0.25 : away < 2.5 ? 0.125 : 0.0;
    float eight = away < 3.5 ? 0.125 : 0.0625;
    float w = mix(mix(four, eight, narrow), away < 0.5 ? 1.0 : 0.0, wide * 0.5);
    luma += dots[tap + 4] * w;
    weight += w;
  }
  luma /= weight;
  float i = 0.0;
  float q = 0.0;
  float chromaWeight = 0.0;
  for (int tap = -4; tap <= 4; tap++) {
    float w = max(0.0, 4.0 - abs(float(tap)));
    float phase = mod(floor(x + float(tap)), 4.0) * 1.5707963 + FIRST_DOT + u_hue;
    float centered = dots[tap + 4] - luma;
    i += centered * cos(phase) * w;
    q += centered * sin(phase) * w;
    chromaWeight += w;
  }
  // Twice the mean is the full strength of the carrier, as the default saturation shows it.
  vec2 iq = vec2(i, q) / chromaWeight * 2.0 / 1.15 * u_saturation;
  float yy = luma + u_blackLevel;
  return yiqToRgb(yy, iq);
}

void main() {
  float jsX = floor(v_uv.x * u_res.x);
  float jsY = u_res.y - 1.0 - floor(v_uv.y * u_res.y);
  float rasterY = floor(jsY * 200.0 / u_res.y);
  vec3 color;
  if (u_mode == 0) {
    float rasterX = floor(jsX * 640.0 / u_res.x);
    color = decodeComposite(rasterX, rasterY);
  } else {
    float rasterX = floor(jsX * 320.0 / u_res.x);
    vec3 source = sourceAt(rasterX, rasterY, 320.0);
    color = u_mode == 3 ? nearestRgbi(source) : nearestFour(source, u_mode - 1);
  }
  float rowPhase = fract(jsY * 200.0 / u_res.y);
  color *= 1.0 - u_scanlines * (1.0 - smoothstep(0.0, 0.18, min(rowPhase, 1.0 - rowPhase)));
  fragColor = vec4(clamp(color, 0.0, 1.0), 1.0);
}
`;

const clamp = (value: unknown, fallback: number, low: number, high: number): number => {
  const parsed = Number(value);
  return Math.max(low, Math.min(high, Number.isFinite(parsed) ? parsed : fallback));
};

const cgaComposite = fragmentFilter<CgaOptions>({
  name: "CGA Composite",
  key: "cga-composite:v2",
  source: FS,
  defaults,
  uniforms: (options) => {
    const mode =
      options.mode === MODE_PALETTE_0
        ? 1
        : options.mode === MODE_PALETTE_1
          ? 2
          : options.mode === MODE_RGBI
            ? 3
            : 0;

    return {
      u_mode: mode,
      u_hue: (clamp(options.hue, defaults.hue, -180, 180) * Math.PI) / 180,
      u_saturation: clamp(options.saturation, defaults.saturation, 0, 2),
      u_bandwidth: clamp(options.monitorBandwidth, defaults.monitorBandwidth, 0.2, 1),
      u_blackLevel: clamp(options.blackLevel, defaults.blackLevel, -0.2, 0.2),
      u_scanlines: clamp(options.scanlineStrength, defaults.scanlineStrength, 0, 0.6),
    };
  },
  details: (_options, values) =>
    values.u_mode === 0
      ? "640-carrier-pixel NTSC artifact decode"
      : "legal CGA direct-drive palette",
});

export default defineFilter({
  name: "CGA Composite",
  func: cgaComposite,
  optionTypes,
  defaults,
  options: defaults,
  description:
    "IBM CGA graphics through legal RGBI palettes or a phase-sensitive NTSC composite artifact-color decoder",
  requiresGL: true,
});
