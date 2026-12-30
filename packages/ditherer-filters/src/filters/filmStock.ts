import { ENUM, RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
vec3 lightOf(vec3 c) { return pow(c, vec3(2.2)); }
/** Density of the finished picture for light in stops from middle gray, which stays as it is. */
float densityOf(float stops, float gamma, float most) {
  float k = 1.204 * gamma / most;
  float start = -log(most / 0.745 - 1.0) / k;
  float density = most / (1.0 + exp(k * (stops - start)));
  // The print or scan is set so that the white of the picture comes close to that of the paper.
  float white = most / (1.0 + exp(k * (2.474 - start)));
  float high = clamp(stops / 2.474, 0.0, 1.0);
  return density - 0.7 * white * high * high;
}
/** Noise with a mean of 0 and a spread of 1, in clumps of this many pixels. */
float clumps(vec2 p, float size, float seed) {
  float sum = 0.0;
  for (int i = 0; i < 4; i++) {
    // Each octave of each frame is from a place of its own, so the grain never drifts.
    vec2 at = floor(hash2(vec2(seed, float(i) * 17.0)) * 1000.0);
    sum += size > 1.2 ? noise(p / size + at) : hash(floor(p) + floor(at));
  }
  return (sum - 2.0) * (size > 1.2 ? 2.33 : 1.732);
}
vec3 shade(vec2 p) {
  int stock = int(u_stock + 0.5);
  // The contrast and blackest black of the slide or print, how much color it keeps, and its
  // granularity: the spread of density, times 1000, seen through a hole of 0.048 mm.
  float gamma = 1.15; float most = 2.2; float vivid = 1.0; float rms = 9.0;
  vec3 tone = vec3(1.0); vec3 sees = vec3(0.0); bool slide = false; bool silver = false;
  if (stock == 0) { gamma = 1.0; vivid = 0.95; tone = vec3(1.05, 1.0, 0.94); }
  if (stock == 1) { gamma = 1.25; vivid = 1.15; rms = 12.0; tone = vec3(1.06, 1.0, 0.90); }
  if (stock == 2) { gamma = 1.55; most = 3.4; vivid = 1.12; rms = 10.0; slide = true; tone = vec3(1.04, 0.99, 0.95); }
  if (stock == 3) { gamma = 1.7; most = 3.6; vivid = 1.4; rms = 9.0; slide = true; tone = vec3(1.0, 0.99, 1.02); }
  if (stock == 4) { gamma = 1.1; vivid = 0.95; rms = 13.0; tone = vec3(0.80, 0.98, 1.28); }
  if (stock == 5) { gamma = 1.3; rms = 17.0; silver = true; sees = vec3(0.30, 0.42, 0.28); }
  if (stock == 6) { gamma = 1.4; rms = 11.0; silver = true; sees = vec3(0.02, 0.48, 0.50); }

  float width = 36.0;
  int frame = int(u_format + 0.5);
  if (frame == 1) width = 56.0;
  if (frame == 2) width = 10.26;
  if (frame == 3) width = 5.79;
  // How many thousandths of a millimeter of the film one pixel shows.
  float micron = width * 1000.0 / max(u_res.x, u_res.y);

  vec3 light = lightOf(src(p));
  // Light that passes through the film bounces off its back, and exposes the red layer
  // from behind in a ring.
  vec3 halo = vec3(0.0);
  float reach = max(1.5, 170.0 / micron);
  for (int i = 0; i < 16; i++) {
    float a = float(i) * 2.39996;
    float r = reach * sqrt((float(i) + 0.5) / 16.0);
    vec3 c = lightOf(src(p + vec2(cos(a), sin(a)) * r));
    float l = lum(c);
    halo += c * smoothstep(0.55, 1.0, l);
  }
  light += u_halation * lum(halo) / 16.0 * vec3(1.6, 0.35, 0.08);

  light *= exp2(u_exposure) * tone;
  vec3 seenLight = silver ? vec3(dot(light, sees)) : max(vec3(0.0), mix(vec3(lum(light)), light, vivid * u_color));
  vec3 stops = log2(max(seenLight, 0.0002) / 0.18);
  gamma *= u_contrast;
  vec3 density = vec3(densityOf(stops.r, gamma, most), densityOf(stops.g, gamma, most), densityOf(stops.b, gamma, most));

  // A smaller piece of film varies more, by the root of its area, down to a clump of grains.
  float grain = 8.0;
  float spread = rms / 1000.0 * 42.5 / max(micron, grain) * u_grain;
  float size = grain / micron;
  float seed = mod(floor(u_time * 25.0 + 0.5), 503.0) * 3.0;
  vec3 rough = vec3(clumps(p, size, seed));
  if (!silver) rough = vec3(rough.r, clumps(p, size, seed + 1.0), clumps(p, size, seed + 2.0));
  // A slide shows the grain it has. A negative has the most in its darkest parts, which are the
  // lights of the print, and the print raises its contrast.
  vec3 silverIn = slide ? density : clamp(0.25 + (stops + 5.0) * 0.17, 0.1, 2.0);
  density += rough * spread * sqrt(max(silverIn, 0.0)) * (slide ? 1.0 : 1.6);
  return pow(clamp(pow(vec3(10.0), -density), 0.0, 1.0), vec3(1.0 / 2.2));
}`;

const filter = shaderFilter({
  name: "Film Stock",
  description:
    "Photo film from light to print: its curve, its colors, and grain that depends on the size of the film",
  shader,
  optionTypes: {
    stock: {
      type: ENUM,
      default: "PORTRAIT",
      desc: "Kind of film",
      options: [
        { name: "Portrait negative", value: "PORTRAIT", desc: "Soft contrast and warm skin" },
        { name: "Drugstore negative", value: "CONSUMER", desc: "Warm, with more grain and color" },
        {
          name: "Classic slide",
          value: "CLASSIC_SLIDE",
          desc: "Deep blacks and fine grain, as Kodachrome 64",
        },
        {
          name: "Vivid slide",
          value: "VIVID_SLIDE",
          desc: "The strongest color and contrast, as Velvia",
        },
        {
          name: "Tungsten movie film",
          value: "TUNGSTEN",
          desc: "Made for lamps, so daylight turns blue",
        },
        { name: "Black and white 400", value: "BW_400", desc: "Clear grain, as Tri-X" },
        { name: "Orthochromatic", value: "ORTHO", desc: "Blind to red, so lips and skin go dark" },
      ],
    },
    format: {
      type: ENUM,
      default: "F35",
      desc: "Size of the film. The smaller it is, the larger its grain in the picture",
      options: [
        { name: "35 mm", value: "F35" },
        { name: "Medium format", value: "F120" },
        { name: "16 mm", value: "F16" },
        { name: "Super 8", value: "S8" },
      ],
    },
    exposure: { type: RANGE, range: [-3, 3], step: 0.1, default: 0, desc: "Exposure in stops" },
    contrast: {
      type: RANGE,
      range: [0.6, 1.6],
      step: 0.05,
      default: 1,
      desc: "Contrast, as from pushing the film",
    },
    color: { type: RANGE, range: [0, 1.5], step: 0.05, default: 1, desc: "Strength of the color" },
    grain: {
      type: RANGE,
      range: [0, 4],
      step: 0.1,
      default: 1,
      desc: "Grain, where 1 is as measured",
    },
    halation: {
      type: RANGE,
      range: [0, 2],
      step: 0.05,
      default: 0.1,
      desc: "Red glow around lights. Most film has a dark backing against it",
    },
    speed: {
      type: RANGE,
      range: [0, 1],
      step: 1,
      default: 1,
      rate: true,
      label: "Moving grain",
      desc: "New grain for each frame of a video",
    },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
