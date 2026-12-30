import { BOOL, COLOR, ENUM, RANGE } from "../constants/controlTypes";
import { SURFACE, SURFACE_OPTION } from "../utils/shape";
import { shaderFilter } from "../utils/shaderFilter";
import { defineFilter } from "./types";

const has2 = (options: { second?: boolean }) => !!options.second;

const place = (axis: string, usual: number) => ({
  type: RANGE,
  range: [-0.3, 1.3],
  step: 0.01,
  default: usual,
  desc: `Where the light is ${axis}. Outside 0 to 1 it is beside the picture`,
});

const filter = shaderFilter({
  name: "Relight",
  description: "Lights the picture anew with lamps you can move, with shadows and shine",
  shape: true,
  optionTypes: {
    lightX: { ...place("across", 0.25), label: "Light across" },
    lightY: { ...place("down", 0.2), label: "Light down" },
    lightHeight: {
      type: RANGE,
      range: [0.02, 1.5],
      step: 0.01,
      default: 0.35,
      label: "Light distance",
      desc: "How far the light is in front of the picture. Close by it grazes the shapes",
    },
    lightColor: { type: COLOR, default: [255, 214, 160], desc: "Color of the light" },
    brightness: { type: RANGE, range: [0, 4], step: 0.05, default: 1.7, desc: "How strong it is" },
    reach: {
      type: RANGE,
      range: [0.1, 3],
      step: 0.05,
      default: 0.9,
      desc: "How far the light carries before it fades",
    },
    second: {
      type: BOOL,
      default: true,
      label: "Second light",
      desc: "Another lamp, such as a colored one from behind",
    },
    secondX: { ...place("across", 1.05), label: "Second across", visibleWhen: has2 },
    secondY: { ...place("down", 0.55), label: "Second down", visibleWhen: has2 },
    secondColor: {
      type: COLOR,
      default: [70, 120, 255],
      desc: "Color of the second light",
      visibleWhen: has2,
    },
    secondBrightness: {
      type: RANGE,
      range: [0, 4],
      step: 0.05,
      default: 1,
      desc: "How strong the second light is",
      visibleWhen: has2,
    },
    ambient: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.3,
      label: "Room light",
      desc: "How much of the picture shows without the lamps",
    },
    depth: {
      type: RANGE,
      range: [0, 3],
      step: 0.05,
      default: 1,
      desc: "How far the shapes stand out",
    },
    detail: {
      type: RANGE,
      range: [0, 1],
      step: 0.05,
      default: 0.35,
      desc: "How much the light catches on fine texture",
    },
    shadows: { type: RANGE, range: [0, 1], step: 0.05, default: 0.6, desc: "How dark shadows are" },
    material: {
      type: ENUM,
      options: [
        { name: "Matte", value: "MATTE", desc: "Like paper or plaster." },
        { name: "Satin", value: "SATIN", desc: "A soft, wide shine." },
        { name: "Wet", value: "WET", desc: "Small, bright highlights." },
        { name: "Metal", value: "METAL", desc: "Shines in its own color." },
      ],
      default: "SATIN",
      desc: "What everything seems to be made of",
    },
    surface: { ...SURFACE_OPTION, default: SURFACE.SHAPE },
  },
  shader: `
vec3 light(vec2 p, vec3 n, float here, vec3 base, vec2 at, vec3 color, float power) {
  float unit = min(u_res.x, u_res.y);
  vec3 to = vec3(at * u_res - p, 0.0) / unit;
  to.z = u_lightHeight + 0.35 * u_depth * (0.5 - here);
  float far = length(to);
  vec3 l = to / far;
  float lit = max(dot(n, l), 0.0);
  // Walks toward the light. What stands higher than the ray is in its way, and soft at its edge.
  float shade_ = 1.0;
  if (u_shadows > 0.0 && lit > 0.0) {
    float reachPx = min(length(to.xy) * unit, unit * 0.45);
    vec2 dir = normalize(to.xy + 1e-5);
    float rise = to.z / max(length(to.xy), 0.02);
    float jitter = hash(p);
    for (int i = 0; i < 24; i++) {
      float t = (float(i) + jitter) / 24.0;
      float walked = reachPx * t * t + 1.5;
      float over = (nearAt(p + dir * walked) - here) * 0.35 * u_depth - rise * walked / unit;
      shade_ = min(shade_, 1.0 - smoothstep(0.004, 0.035, over));
    }
  }
  float fade = 1.0 / (1.0 + pow(far / u_reach, 2.0) * 1.6);
  vec3 h = normalize(l + vec3(0.0, 0.0, 1.0));
  float shine = max(dot(n, h), 0.0), gloss = 0.0;
  if (u_material > 2.5) gloss = pow(shine, 26.0) * 1.7;
  else if (u_material > 1.5) gloss = pow(shine, 110.0) * 1.5;
  else if (u_material > 0.5) gloss = pow(shine, 18.0) * 0.28;
  vec3 tint = u_material > 2.5 ? base * 1.6 : vec3(1.0);
  float body = u_material > 2.5 ? 0.6 : 1.0;
  vec3 got = base * lit * body + tint * gloss * step(0.0001, lit);
  return color * color * power * fade * got * mix(1.0, shade_, u_shadows);
}
vec3 shade(vec2 p) {
  vec3 c = src(p);
  // Light adds up as energy, not as screen values.
  vec3 base = c * c;
  float here = nearAt(p), unit = min(u_res.x, u_res.y);
  // Wide for the roundness of whole shapes, and narrow for their edges.
  vec3 wide = normalAt(p, max(4.0, unit / 22.0), 0.75 * u_depth);
  vec3 narrow = normalAt(p, max(2.0, unit / 90.0), 0.3 * u_depth);
  vec3 n = normalize(vec3(wide.xy / wide.z * 0.75 + narrow.xy / narrow.z * 0.4, 1.0));
  vec2 fine = vec2(lum(src(p + vec2(1.0, 0.0))) - lum(src(p - vec2(1.0, 0.0))),
                   lum(src(p + vec2(0.0, 1.0))) - lum(src(p - vec2(0.0, 1.0))));
  n = normalize(n + vec3(-fine * u_detail * 1.6, 0.0));
  vec3 sum = base * u_ambient * (0.75 + 0.25 * n.z);
  vec3 lamps = light(p, n, here, base, vec2(u_lightX, u_lightY), u_lightColor, u_brightness * 1.5);
  if (u_second > 0.5) lamps += light(p, n, here, base, vec2(u_secondX, u_secondY), u_secondColor, u_secondBrightness * 1.5);
  sum += lamps;
  // Very bright places keep their color a little longer. Without lamps the picture stays as it is.
  float strong = min(1.0, 8.0 * max(lamps.r, max(lamps.g, lamps.b)));
  sum = mix(sum, 1.0 - exp(-sum), strong * smoothstep(0.5, 1.2, max(sum.r, max(sum.g, sum.b))));
  return sqrt(max(sum, 0.0));
}`,
});

export default defineFilter(filter);
