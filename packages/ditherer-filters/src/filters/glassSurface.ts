import { PALETTE, RANGE } from "../constants/controlTypes";
import { defineFilter } from "./types";
import { nearest } from "../palettes/index";
import { fragmentFilter } from "../utils/fragmentFilter";

const FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;
uniform sampler2D u_source;
uniform vec2 u_res;
uniform float u_thickness;
uniform float u_ior;
uniform float u_roughness;
uniform float u_dispersion;
uniform float u_dropletScale;
uniform float u_sourceInfluence;
uniform float u_time;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float dropletField(vec2 uv) {
  // Cells are square on the screen, and hold their whole droplet.
  vec2 grid = uv * vec2(1.0, u_res.y / max(u_res.x, 1.0)) * u_dropletScale;
  vec2 id = floor(grid);
  vec2 f = fract(grid) - 0.5;
  float radius = mix(0.13, 0.38, hash(id + 9.1));
  vec2 center = (vec2(hash(id), hash(id + 17.3)) * 2.0 - 1.0) * vec2(0.5 - radius, 0.42 - radius);
  center.y += sin(u_time * 0.7 + hash(id) * 6.283) * 0.08;
  float d = length(f - center) / radius;
  return max(0.0, 1.0 - d * d);
}
/** How far to the side, in pixels, a ray from straight ahead leaves the glass. */
vec2 bend(vec3 normal, float ior) {
  vec3 ray = refract(vec3(0.0, 0.0, -1.0), normal, 1.0 / max(1.0, ior));
  return ray.xy / max(-ray.z, 0.001) * u_thickness;
}
float surface(vec2 uv) {
  vec3 c = texture(u_source, clamp(uv, 0.0, 1.0)).rgb;
  float imageHeight = dot(c, vec3(0.2126, 0.7152, 0.0722));
  return mix(dropletField(uv), imageHeight, u_sourceInfluence);
}

void main() {
  vec2 px = 1.0 / max(u_res, vec2(1.0));
  float l = surface(v_uv - vec2(px.x, 0.0));
  float r = surface(v_uv + vec2(px.x, 0.0));
  float d = surface(v_uv - vec2(0.0, px.y));
  float u = surface(v_uv + vec2(0.0, px.y));
  vec3 normal = normalize(vec3((l - r) * u_thickness, (d - u) * u_thickness, 1.0));
  vec3 eye = vec3(0.0, 0.0, 1.0);
  // A color bends with how far its index is above that of air: red least, blue most.
  float strength = u_ior - 1.0, spread = min(u_dispersion / 3.0, 1.0);
  vec2 red = bend(normal, 1.0 + strength * (1.0 - spread)) * px;
  vec2 green = bend(normal, u_ior) * px;
  vec2 blue = bend(normal, 1.0 + strength * (1.0 + spread)) * px;
  float jitter = (hash(floor(v_uv * u_res) + floor(u_time * 13.0)) - 0.5) * u_roughness;
  vec2 rough = vec2(jitter, -jitter) * px * 3.0;
  float cr = texture(u_source, clamp(v_uv + rough + red, 0.0, 1.0)).r;
  float cg = texture(u_source, clamp(v_uv + rough + green, 0.0, 1.0)).g;
  float cb = texture(u_source, clamp(v_uv + rough + blue, 0.0, 1.0)).b;
  float fresnel = pow(1.0 - max(dot(normal, eye), 0.0), 3.0);
  float highlight = pow(max(dot(reflect(normalize(vec3(-0.4, 0.5, -1.0)), normal), eye), 0.0), 32.0);
  vec3 rgb = vec3(cr, cg, cb) + fresnel * vec3(0.18, 0.24, 0.32) + highlight * (1.0 - u_roughness);
  fragColor = vec4(clamp(rgb, 0.0, 1.0), texture(u_source, v_uv).a);
}`;

export const optionTypes = {
  thickness: {
    type: RANGE,
    range: [1, 80],
    step: 1,
    default: 28,
    desc: "Glass thickness and refraction travel distance",
  },
  ior: { type: RANGE, range: [1.01, 2.5], step: 0.01, default: 1.45, desc: "Index of refraction" },
  roughness: {
    type: RANGE,
    range: [0, 1],
    step: 0.05,
    default: 0.12,
    desc: "Micro-surface blur and highlight breakup",
  },
  dispersion: {
    type: RANGE,
    range: [0, 3],
    step: 0.05,
    default: 0.55,
    desc: "Prismatic separation of red, green, and blue rays",
  },
  dropletScale: {
    type: RANGE,
    range: [2, 40],
    step: 1,
    default: 12,
    desc: "Scale of the procedural droplet surface",
  },
  sourceInfluence: {
    type: RANGE,
    range: [0, 1],
    step: 0.05,
    default: 0.35,
    desc: "How much source luminance shapes the glass",
  },
  animateSpeed: {
    type: RANGE,
    rate: true,
    range: [0, 3],
    step: 0.05,
    default: 0.35,
    desc: "Droplet motion speed",
  },
  palette: { type: PALETTE, default: nearest, desc: "Optional output palette quantization" },
};

export const defaults = {
  thickness: optionTypes.thickness.default,
  ior: optionTypes.ior.default,
  roughness: optionTypes.roughness.default,
  dispersion: optionTypes.dispersion.default,
  dropletScale: optionTypes.dropletScale.default,
  sourceInfluence: optionTypes.sourceInfluence.default,
  animateSpeed: optionTypes.animateSpeed.default,
  palette: { ...optionTypes.palette.default, options: { levels: 256 } },
};

const glassSurface = fragmentFilter({
  name: "Glass Surface",
  key: "glassSurface",
  source: FS,
  defaults,
  smooth: true,
  uniforms: (options, frame) => ({
    u_thickness: options.thickness,
    u_ior: options.ior,
    u_roughness: options.roughness,
    u_dispersion: options.dispersion,
    u_dropletScale: options.dropletScale,
    u_sourceInfluence: options.sourceInfluence,
    u_time: frame * options.animateSpeed * 0.05,
  }),
  details: (options) => `ior=${options.ior}`,
});

export default defineFilter({
  name: "Glass Surface",
  func: glassSurface,
  optionTypes,
  options: defaults,
  defaults,
  description: "Trace refracted rays through image-shaped animated glass and droplets",
  temporal: true,
  autoAnimate: true,
  autoAnimateFps: 30,
  requiresGL: true,
});
