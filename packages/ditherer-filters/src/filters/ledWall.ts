import { RANGE } from "../constants/controlTypes";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const shader = `
/** The light of the wall at a point, seen by one color of the sensor. */
float wall(vec2 p, vec3 pick) {
  vec2 mid = u_res * 0.5;
  vec2 q = turn(radians(u_angle)) * (p - mid) + mid;
  vec2 cell = floor(q / u_pitch), f = fract(q / u_pitch) - 0.5;
  vec3 c = pow(src(turn(-radians(u_angle)) * ((cell + 0.5) * u_pitch - mid) + mid), vec3(2.2));
  vec2 lamp = pick.r > 0.5 ? vec2(-0.2, 0.12) : pick.g > 0.5 ? vec2(0.2, 0.12) : vec2(0.0, -0.2);
  float d = length(f - lamp);
  float light = exp(-d * d * 26.0) * 3.2 + 0.12;
  // Modules are never quite equal, and join with a dark seam.
  vec2 module = floor(cell / 32.0), edge = abs(mod(cell, 32.0) - 15.5);
  light *= 1.0 + (hash(module + 5.0) - 0.5) * 0.28 * u_panels;
  light *= 1.0 - 0.5 * u_panels * step(15.0, max(edge.x, edge.y));
  return dot(c, pick) * light;
}
vec3 shade(vec2 p) {
  // The sites of the sensor lie half a pixel off, right on the border between two lamps when the
  // pitch is whole. Interpolation error there must not choose the lamp.
  p = floor(p) + 0.5;
  vec2 mid = u_res * 0.5, q = turn(radians(u_angle)) * (p - mid) + mid;
  seen = raw(turn(-radians(u_angle)) * ((floor(q / u_pitch) + 0.5) * u_pitch - mid) + mid).a;
  vec3 fine = vec3(0.0), soft = vec3(0.0);
  for (int i = 0; i < 3; i++) {
    vec3 pick = vec3(i == 0, i == 1, i == 2);
    // The sensor has each color at another place, so the lamps beat with it.
    vec2 site = (vec2(i == 2, i == 0) - 0.5);
    float sharp = wall(p + site, pick), sum = 0.0;
    for (int k = 0; k < 5; k++)
      sum += wall(p + site + turn(float(k) * 1.2566) * vec2(u_pitch * 0.45, 0.0), pick);
    fine[i] = sharp;
    soft[i] = (sharp + sum) / 6.0;
  }
  vec3 c = mix(soft, fine, u_moire);
  // The lamps are refreshed line by line, faster than the shutter but not by much.
  float roll = fract(p.y / u_res.y * 2.3 - u_time * 0.35);
  c *= 1.0 - u_scan * 0.6 * smoothstep(0.0, 0.05, roll) * (1.0 - smoothstep(0.32, 0.37, roll));
  c = c / (1.0 + c * 0.35) * 1.75;
  return pow(max(c, 0.0), vec3(1.0 / 2.2));
}`;

const filter = shaderFilter({
  name: "LED Wall",
  description: "A video wall filmed by a camera, with moiré, dark rolling bands and uneven panels",
  shader,
  animated: true,
  optionTypes: {
    pitch: {
      type: RANGE,
      label: "Lamp spacing",
      range: [2, 24],
      step: 0.1,
      default: 4.3,
      desc: "Distance between lamps in pixels. Small ones give more moiré",
    },
    angle: { type: RANGE, range: [-20, 20], step: 0.5, default: 3, desc: "Tilt of the camera" },
    moire: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.6,
      desc: "How sharp the camera sees it",
    },
    scan: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.4,
      desc: "Dark bands of the refresh",
    },
    panels: {
      type: RANGE,
      label: "Uneven panels",
      range: [0, 1],
      step: 0.05,
      default: 0.5,
      desc: "How uneven the panels are",
    },
    speed: {
      type: RANGE,
      range: [0, 3],
      step: 0.1,
      default: 1,
      desc: "Speed of the bands",
      rate: true,
    },
  },
});

export const { optionTypes, defaults } = filter;
export default defineFilter(filter);
