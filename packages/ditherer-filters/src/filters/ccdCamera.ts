import { ENUM, RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const GRID = `
/** Pixels of the picture for each one of the sensor. */
float siteSize() {
  int camera = int(u_camera + 0.5);
  float across = camera == 0 ? 2048.0 : camera == 1 ? 1280.0 : camera == 2 ? 720.0 : 640.0;
  return max(1.0, max(u_res.x, u_res.y) / across);
}
`;
const shader = `${GRID}
float streakAt(float x, float size) {
  // Light also reaches the shift registers while the picture moves down through them, so
  // something very bright leaves an even line over its whole column.
  float sum = 0.0;
  for (int i = 0; i < 48; i++) {
    float v = lum(src(vec2(x, (float(i) + 0.5) / 48.0 * u_res.y)));
    sum += smoothstep(0.94, 1.0, v);
  }
  return sum / 48.0 * u_smear;
}
/** What one photosite counts, behind its color filter. Each passes a little of the others. */
float site(vec2 cell, float size, float streak) {
  vec2 at = (cell + 0.5) * size;
  vec3 light = pow(area(at, size), vec3(2.2));
  vec2 off = at / u_res - 0.5;
  light *= 1.0 - 0.45 * dot(off, off);
  vec2 odd = mod(cell, 2.0);
  vec3 sees = odd.x + odd.y > 1.5 ? vec3(0.03, 0.14, 0.83)
            : odd.x + odd.y < 0.5 ? vec3(0.80, 0.17, 0.03) : vec3(0.10, 0.80, 0.10);
  float signal = (dot(light, sees) + streak) * exp2(u_exposure);
  // The well holds few electrons, and at a higher ISO the camera uses only part of it.
  float well = 12000.0 * 100.0 / u_iso;
  float seed = floor(u_time * 25.0 + 0.5);
  float luck = 0.0;
  for (int i = 0; i < 4; i++) luck += hash(cell + float(i) * 31.7 + mod(seed, 97.0) * 7.3);
  luck = (luck - 2.0) * 1.732;
  signal += luck * sqrt(max(signal, 0.0) * well + 144.0) / well;
  return clamp(signal, 0.0, 1.0);
}
vec3 shade(vec2 p) {
  float size = siteSize();
  vec2 q = p / size - 0.5;
  vec2 base = floor(q + 0.5);
  float streak = streakAt((base.x + 0.5) * size, size);
  // Fill in the two colors that each site lacks from those around it.
  vec3 sum = vec3(0.0);
  vec3 all_ = vec3(0.00001);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 cell = base + vec2(x, y);
    vec2 d = abs(cell - q);
    vec2 odd = mod(cell, 2.0);
    float turn = odd.x + odd.y;
    vec3 is = turn > 1.5 ? vec3(0.0, 0.0, 1.0) : turn < 0.5 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
    float w = max(0.02, (1.5 - d.x) * (1.5 - d.y));
    sum += is * w * site(cell, size, streak);
    all_ += is * w;
  }
  vec3 raw_ = sum / all_;
  // Undo the overlap of the filters. Where a color ran full, this shifts the hue.
  vec3 fixed_ = vec3(dot(raw_, vec3(1.30, -0.27, -0.03)), dot(raw_, vec3(-0.15, 1.31, -0.16)), dot(raw_, vec3(-0.01, -0.23, 1.24)));
  return pow(clamp(fixed_, 0.0, 1.0), vec3(1.0 / 2.2));
}`;

const finish = `${GRID}
vec3 finish(vec2 p) {
  float size = siteSize();
  vec3 c = painted(p).rgb;
  // The camera smooths color more than brightness, then draws hard outlines.
  vec3 wide = vec3(0.0);
  float near = 0.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 d = vec2(x, y) * size;
    wide += painted(p + d * 2.0).rgb;
    near += lum(painted(p + d).rgb);
  }
  wide /= 9.0;
  near /= 9.0;
  float y = lum(c);
  float edge = clamp((y - near) * 2.2 * u_sharpen, -0.22, 0.22);
  // A curve that looks good on a small screen.
  float t = clamp(y + edge, 0.0, 1.0);
  t = mix(t, t * t * (3.0 - 2.0 * t), u_punch * 0.6);
  vec3 color = (wide - lum(wide)) * (1.0 + 0.45 * u_punch);
  return t + color;
}`;

const filter = shaderFilter({
  name: "CCD Camera",
  description:
    "Small digital camera of around 2000: few photosites that fill up fast, streaks from lights and hard sharpening",
  shader,
  finish,
  optionTypes: {
    camera: {
      type: ENUM,
      default: "COMPACT",
      desc: "How many photosites the sensor has across",
      options: [
        { name: "Compact, 3 megapixels", value: "COMPACT", desc: "2048 across" },
        { name: "Early compact", value: "EARLY", desc: "1280 across" },
        { name: "Camcorder", value: "CAMCORDER", desc: "720 across" },
        { name: "Webcam", value: "WEBCAM", desc: "640 across" },
      ],
    },
    iso: {
      type: RANGE,
      range: [50, 1600],
      step: 50,
      default: 200,
      label: "ISO",
      desc: "More noise and less room for bright light",
    },
    exposure: { type: RANGE, range: [-2, 2], step: 0.1, default: 0.3, desc: "Exposure in stops" },
    smear: {
      type: RANGE,
      range: [0, 2],
      step: 0.05,
      default: 0.4,
      desc: "Upright streaks through bright lights",
    },
    sharpen: {
      type: RANGE,
      range: [0, 2],
      step: 0.05,
      default: 0.8,
      desc: "Halos that the camera draws along edges",
    },
    punch: {
      type: RANGE,
      range: [0, 1.5],
      step: 0.05,
      default: 0.7,
      desc: "Contrast and color added by the camera",
    },
    speed: {
      type: RANGE,
      range: [0, 1],
      step: 1,
      default: 1,
      rate: true,
      label: "Moving noise",
      desc: "New noise for each frame of a video",
    },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
