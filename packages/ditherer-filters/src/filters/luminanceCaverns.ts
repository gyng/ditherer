import { COLOR, PALETTE, RANGE } from "../constants/controlTypes";
import { defineFilter } from "./types";
import { nearest } from "../palettes/index";
import { fragmentFilter } from "../utils/fragmentFilter";

const FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;
uniform sampler2D u_source;
uniform vec2 u_res;
uniform float u_radius;
uniform float u_relief;
uniform float u_twist;
uniform float u_glow;
uniform float u_steps;
uniform float u_time;
uniform float u_yaw;
uniform float u_pitch;
uniform vec3 u_lightColor;

float lum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
// The same projection must round consistently in both renderers. Even a
// tiny change in one tap can move a later step to the far wall of the cave.
vec3 rayPoint(vec3 ro, vec3 rd, float travel) {
  vec2 weights = vec2(1.0, travel);
  return vec3(dot(vec2(ro.x, rd.x), weights),
              dot(vec2(ro.y, rd.y), weights),
              dot(vec2(ro.z, rd.z), weights));
}
vec2 wallUv(vec3 p) {
  float angle = dot(vec3(atan(p.y, p.x), 1.0, p.z), vec3(1.0 / 6.283185, 0.5, u_twist * 0.03));
  float depth = dot(vec2(p.z, u_time), vec2(0.04, 0.015));
  // Mirrored, so that the picture meets itself without a seam.
  return abs(fract(vec2(angle, depth)) * 2.0 - 1.0);
}
float tunnelRadius(vec3 p) {
  float imageHeight = lum(texture(u_source, wallUv(p)).rgb);
  float strata = sin(dot(vec2(p.z, atan(p.y, p.x)), vec2(2.7, 3.0))) * 0.04;
  // Rock never closes in on the camera, which sways by less than this.
  return max(0.16, dot(vec2(u_radius, imageHeight - 0.5), vec2(1.0, u_relief)) + strata);
}

// Looks up by u_pitch, then right by u_yaw, both in degrees.
vec3 looking(vec3 d) {
  float p = radians(u_pitch), y = radians(u_yaw);
  float up = d.y * cos(p) + d.z * sin(p), ahead = d.z * cos(p) - d.y * sin(p);
  return vec3(d.x * cos(y) + ahead * sin(y), up, ahead * cos(y) - d.x * sin(y));
}

void main() {
  vec2 screen = v_uv * 2.0 - 1.0;
  screen.x *= u_res.x / max(u_res.y, 1.0);
  vec3 ro = vec3(sin(u_time * 0.17) * 0.08, cos(u_time * 0.13) * 0.08, u_time);
  vec3 rd = normalize(looking(vec3(screen * 0.72, 1.0)));
  float travel = 0.0;
  vec3 p = ro;
  bool hit = false;
  float before = 0.0;
  float maxSteps = clamp(u_steps, 24.0, 96.0);
  for (int i = 0; i < 96; i++) {
    if (float(i) >= maxSteps) break;
    p = rayPoint(ro, rd, travel);
    float d = tunnelRadius(p) - length(p.xy);
    if (d < 0.002) { hit = true; break; }
    before = travel;
    travel += max(0.008, d * 0.55);
    if (travel > 14.0) break;
  }
  if (!hit) {
    fragColor = vec4(vec3(0.005, 0.008, 0.015), 1.0);
    return;
  }
  // The last step may have gone through the rock; close in on its surface.
  float inside = travel;
  for (int i = 0; i < 5; i++) {
    travel = 0.5 * (before + inside);
    p = rayPoint(ro, rd, travel);
    if (tunnelRadius(p) - length(p.xy) < 0.0) inside = travel; else before = travel;
  }
  float e = 0.006;
  vec3 n = normalize(vec3(
    (tunnelRadius(p + vec3(e,0,0)) - length((p + vec3(e,0,0)).xy)) - (tunnelRadius(p - vec3(e,0,0)) - length((p - vec3(e,0,0)).xy)),
    (tunnelRadius(p + vec3(0,e,0)) - length((p + vec3(0,e,0)).xy)) - (tunnelRadius(p - vec3(0,e,0)) - length((p - vec3(0,e,0)).xy)),
    (tunnelRadius(p + vec3(0,0,e)) - length((p + vec3(0,0,e)).xy)) - (tunnelRadius(p - vec3(0,0,e)) - length((p - vec3(0,0,e)).xy))
  ));
  vec3 material = texture(u_source, wallUv(p)).rgb;
  vec3 lamp = ro + looking(vec3(0.0, 0.0, 0.35));
  vec3 lightDir = normalize(lamp - p);
  float diffuse = 0.12 + 0.95 * max(dot(n, lightDir), 0.0);
  float mineral = pow(max(lum(material) - 0.55, 0.0) * 2.2, 2.0) * u_glow;
  float fog = exp(-travel * 0.08);
  vec3 rgb = material * diffuse * fog + (u_lightColor / 255.0) * (mineral + 0.08 / (0.2 + travel));
  fragColor = vec4(clamp(rgb, 0.0, 1.0), 1.0);
}`;

export const optionTypes = {
  radius: {
    type: RANGE,
    range: [0.35, 1.4],
    step: 0.05,
    default: 0.78,
    desc: "Base radius of the fly-through tunnel",
  },
  relief: {
    type: RANGE,
    range: [0, 1],
    step: 0.05,
    default: 0.42,
    desc: "How strongly source luminance carves the cavern wall",
  },
  twist: {
    type: RANGE,
    range: [-4, 4],
    step: 0.1,
    default: 0.8,
    desc: "Spiral twist applied along the tunnel",
  },
  glow: {
    type: RANGE,
    range: [0, 4],
    step: 0.1,
    default: 1.3,
    desc: "Emission from bright mineral regions",
  },
  steps: {
    type: RANGE,
    range: [24, 96],
    step: 8,
    default: 72,
    desc: "Maximum wall-intersection steps",
  },
  speed: {
    type: RANGE,
    rate: true,
    range: [0, 3],
    step: 0.05,
    default: 0.65,
    desc: "Forward flight speed",
  },
  lightColor: {
    type: COLOR,
    default: [120, 196, 255],
    desc: "Explorer lamp and mineral glow color",
  },
  yaw: {
    type: RANGE,
    range: [-180, 180],
    step: 1,
    default: 0,
    desc: "Turns the camera left or right. Drag over the picture with the right mouse button",
  },
  pitch: {
    type: RANGE,
    range: [-80, 80],
    step: 1,
    default: 0,
    desc: "Tilts the camera up or down. Drag over the picture with the right mouse button",
  },
  palette: { type: PALETTE, default: nearest, desc: "Optional output palette quantization" },
};
export const defaults = {
  radius: optionTypes.radius.default,
  relief: optionTypes.relief.default,
  twist: optionTypes.twist.default,
  glow: optionTypes.glow.default,
  steps: optionTypes.steps.default,
  speed: optionTypes.speed.default,
  lightColor: optionTypes.lightColor.default,
  yaw: optionTypes.yaw.default,
  pitch: optionTypes.pitch.default,
  palette: { ...optionTypes.palette.default, options: { levels: 256 } },
};

const luminanceCaverns = fragmentFilter({
  name: "Luminance Caverns",
  key: "luminanceCaverns",
  source: FS,
  defaults,
  smooth: true,
  uniforms: (options, frame) => ({
    u_radius: options.radius,
    u_relief: options.relief,
    u_twist: options.twist,
    u_glow: options.glow,
    u_steps: options.steps,
    u_yaw: options.yaw ?? 0,
    u_pitch: options.pitch ?? 0,
    u_time: frame * options.speed * 0.035,
    u_lightColor: [options.lightColor[0], options.lightColor[1], options.lightColor[2]],
  }),
  details: (options) => `${options.steps} steps`,
});

export default defineFilter({
  name: "Luminance Caverns",
  func: luminanceCaverns,
  optionTypes,
  options: defaults,
  defaults,
  camera: { across: ["yaw", -1], down: ["pitch", 1] },
  description: "Fly through glowing cavern walls carved and colored by the source image",
  temporal: true,
  autoAnimate: true,
  autoAnimateFps: 30,
  requiresGL: true,
});
