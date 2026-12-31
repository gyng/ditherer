import { RANGE } from "../constants/controlTypes";
import { SURFACE_OPTION } from "../utils/shape";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
float ground(vec2 p) { return nearAt(p) * u_height * min(u_res.x, u_res.y); }
vec3 shade(vec2 p) {
  // The beam comes down from the left, at this angle from straight down.
  float angle = u_angle * PI / 180.0;
  float lean = cos(angle) / sin(angle);
  float most = u_height * min(u_res.x, u_res.y) * lean;
  // Radar sorts echoes by distance. A top is nearer than its foot, so it lands to the left of
  // where it stands, and a steep slope folds onto the ground before it.
  float stride = max(1.0, most / 30.0);
  // The longest shadow, of the highest ground.
  float reach = u_height * min(u_res.x, u_res.y) / lean;
  float echo = 0.0;
  float before = ground(vec2(p.x - stride, p.y));
  float landed = p.x - stride - before * lean;
  for (int i = 0; i <= 32; i++) {
    float x = p.x + float(i) * stride;
    float height = ground(vec2(x, p.y));
    float lands = x - height * lean;
    // The echoes of the ground between these two spread over the pixels between, so the share of
    // this pixel is how much of them falls on it.
    float width = max(abs(lands - landed), 0.5);
    float middle = (landed + lands) * 0.5;
    float share = min(p.x + 0.5, middle + width * 0.5) - max(p.x - 0.5, middle - width * 0.5);
    if (share > 0.0) {
      float part = clamp(0.5 + (p.x - middle) / width * (lands < landed ? -1.0 : 1.0), 0.0, 1.0);
      vec2 g = vec2(x - stride * (1.0 - part), p.y);
      // The ground itself, as a guess below it would lie in its own shadow.
      float h = ground(g);
      // What the beam cannot reach behind a hill sends nothing back.
      float lit = 1.0;
      for (int k = 1; k <= 24; k++) {
        float back = float(k * k) * reach / 576.0 + 1.0;
        lit *= 1.0 - smoothstep(0.0, 3.0, ground(g - vec2(back, 0.0)) - h - back * lean);
      }
      float slope = (ground(g + vec2(2.0, 0.0)) - ground(g - vec2(2.0, 0.0))) / 4.0;
      float facing = clamp(cos(angle - atan(slope)), 0.02, 1.0);
      // Rough and bright places scatter, and smooth dark ones reflect the beam away.
      float rough = 0.05 + 0.95 * pow(lum(src(g)), 1.6);
      echo += share / width * stride * lit * rough * facing * facing;
    }
    before = height;
    landed = lands;
  }
  // Waves from many small things in one cell add up at random. The strength of a single look
  // is spread exponentially, and each further look evens it out.
  float grain = max(1.0, u_cell);
  // With cells of 1.5 pixels, some places lie right between two of them.
  vec2 cell = floor(p / grain + 0.001);
  float looks = max(1.0, floor(u_looks + 0.5));
  float speckle = 0.0;
  for (int i = 0; i < 16; i++) {
    float use = float(i) < looks ? 1.0 : 0.0;
    speckle -= use * log(max(0.0005, hash(cell + float(i) * vec2(53.0, 97.0))));
  }
  speckle /= looks;
  float power = echo * mix(1.0, speckle, u_speckle) * exp2(u_gain);
  return vec3(sqrt(clamp(power, 0.0, 1.0)));
}`;

const filter = shaderFilter({
  name: "Satellite Radar",
  description:
    "Synthetic aperture radar, with bright slopes that lean toward the satellite, shadows behind them and speckle",
  shape: true,
  shader,
  optionTypes: {
    surface: SURFACE_OPTION,
    height: { type: RANGE, range: [0, 0.3], step: 0.01, default: 0.08, desc: "Height of the land" },
    angle: {
      type: RANGE,
      range: [15, 60],
      step: 1,
      default: 35,
      label: "Beam angle",
      desc: "From straight down. A small angle folds the hills over, a large one gives long shadows",
    },
    looks: {
      type: RANGE,
      label: "Echoes averaged",
      range: [1, 16],
      step: 1,
      default: 4,
      desc: "How many echoes are averaged. Four times as many leave half the speckle",
    },
    speckle: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 1,
      desc: "Strength of the speckle",
    },
    cell: {
      type: RANGE,
      range: [1, 8],
      step: 0.5,
      default: 1.5,
      label: "Cell size",
      desc: "Size of the speckle in pixels",
    },
    gain: { type: RANGE, range: [-3, 3], step: 0.1, default: -0.2, desc: "Brightness in stops" },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
