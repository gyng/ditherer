import { BOOL, COLOR, ENUM, RANGE } from "../constants/controlTypes";
import { renderGLSinglePass } from "../utils/glSinglePass";
import { logFilterBackend } from "../utils/index";
import { rimDirection } from "./animeProductionContracts";
import { defineFilter, type FilterCanvas } from "./types";

const SIDE = { DARK: "DARK", LIGHT: "LIGHT", BOTH: "BOTH" } as const;

const fragmentShader = `#version 300 es
precision highp float;

uniform sampler2D u_source;
uniform vec2 u_res;
uniform vec2 u_direction;
uniform float u_width;
uniform float u_threshold;
uniform float u_intensity;
uniform float u_halo;
uniform vec3 u_color;
uniform int u_side;
uniform bool u_protectHighlights;

in vec2 v_uv;
out vec4 outColor;

const int STEPS = 8;

float luma(vec3 color) {
  return dot(color, vec3(0.2126, 0.7152, 0.0722));
}

// Preserve the interpolated UV at half-texel ties, but choose the texel
// before a lower-precision nearest sampler can move a diagonal tap.
vec3 tap(vec2 uv) {
  ivec2 at = ivec2(clamp(uv, 0.0, 1.0) * u_res);
  return texelFetch(u_source, clamp(at, ivec2(0), ivec2(u_res) - 1), 0).rgb;
}

// The picture without its texture, so that a rim follows shapes.
vec3 shape(vec2 uv) {
  vec2 p = max(1.0, u_width * 0.4) / u_res;
  return (tap(uv) * 2.0
    + tap(uv + vec2(p.x, p.y)) + tap(uv + vec2(-p.x, p.y))
    + tap(uv + vec2(p.x, -p.y)) + tap(uv - vec2(p.x, p.y))) / 6.0;
}

// How much of a border lies between two places, seen from the side that is lit.
float border(vec3 here, vec3 there) {
  vec3 delta = there - here;
  float size = sqrt(dot(delta, delta) / 3.0);
  float brighter = luma(there) - luma(here);
  if (u_side == 0) size *= smoothstep(0.0, 0.06, brighter);
  else if (u_side == 1) size *= smoothstep(0.0, 0.06, -brighter);
  return smoothstep(u_threshold, u_threshold + 0.14, size);
}

void main() {
  vec4 source = texture(u_source, v_uv);
  vec3 here = shape(v_uv);
  float rim = 0.0;
  float glow = 0.0;
  for (int k = 1; k <= STEPS; k++) {
    float part = float(k) / float(STEPS);
    // The closer the border, the brighter: a rim fades into the shape.
    float near = border(here, shape(v_uv + u_direction * u_width * part / u_res));
    rim = max(rim, near * (1.0 - part * part * 0.75));
    glow += border(here, shape(v_uv + u_direction * u_width * (1.0 + part * 4.0) / u_res)) * (1.0 - part);
  }
  float guard = u_protectHighlights ? 1.0 - smoothstep(0.76, 1.0, luma(source.rgb)) * 0.75 : 1.0;
  float strength = (rim + glow / float(STEPS) * 1.6 * u_halo) * u_intensity * guard;
  vec3 light = clamp(u_color * strength, 0.0, 1.0);
  // Past full strength the core of the rim burns out to white.
  light = mix(light, vec3(1.0), clamp(strength - 1.0, 0.0, 1.0) * rim * 0.7);
  outColor = vec4(1.0 - (1.0 - source.rgb) * (1.0 - light), source.a);
}`;

export const optionTypes = {
  angle: {
    type: RANGE,
    range: [-180, 180],
    step: 1,
    default: -38,
    desc: "Where the light comes from: 0 is the right, -90 the top",
  },
  width: {
    type: RANGE,
    range: [1, 24],
    step: 0.5,
    default: 6,
    desc: "How far the light reaches into a shape",
  },
  side: {
    type: ENUM,
    options: [
      {
        name: "Darker side",
        value: SIDE.DARK,
        desc: "Lights shapes that stand before something brighter.",
      },
      {
        name: "Brighter side",
        value: SIDE.LIGHT,
        desc: "Lights shapes that stand before something darker.",
      },
      { name: "Both", value: SIDE.BOTH },
    ],
    default: SIDE.DARK as string,
    desc: "Which side of a border is lit",
  },
  threshold: {
    type: RANGE,
    range: [0.01, 0.4],
    step: 0.01,
    default: 0.12,
    desc: "Minimum directional color contrast that receives rim light",
  },
  intensity: {
    type: RANGE,
    range: [0, 2],
    step: 0.05,
    default: 0.9,
    desc: "Brightness of the colored contour light",
  },
  halo: {
    type: RANGE,
    range: [0, 1],
    step: 0.05,
    default: 0.4,
    desc: "Amount of broader glow surrounding the narrow rim",
  },
  color: { type: COLOR, default: [113, 221, 255], desc: "Color of the composited rim and halo" },
  protectHighlights: {
    type: BOOL,
    default: true,
    desc: "Reduce the effect over highlights that are already near white",
  },
};

export const defaults = {
  angle: optionTypes.angle.default,
  width: optionTypes.width.default,
  side: optionTypes.side.default,
  threshold: optionTypes.threshold.default,
  intensity: optionTypes.intensity.default,
  halo: optionTypes.halo.default,
  color: optionTypes.color.default,
  protectHighlights: optionTypes.protectHighlights.default,
};

const animeRimLight = (input: FilterCanvas, options = defaults) => {
  const resolved = { ...defaults, ...options };
  const direction = rimDirection(resolved.angle);
  const color = resolved.color as [number, number, number];
  const output = renderGLSinglePass({
    source: input,
    width: input.width,
    height: input.height,
    key: "anime-rim-light-v2",
    fragmentShader,
    uniformNames: [
      "u_direction",
      "u_width",
      "u_threshold",
      "u_intensity",
      "u_halo",
      "u_color",
      "u_side",
      "u_protectHighlights",
    ],
    setUniforms: (gl, uniforms) => {
      gl.uniform2f(uniforms.u_direction, direction.x, -direction.y);
      gl.uniform1f(uniforms.u_width, resolved.width);
      gl.uniform1f(uniforms.u_threshold, resolved.threshold);
      gl.uniform1f(uniforms.u_intensity, resolved.intensity);
      gl.uniform1f(uniforms.u_halo, resolved.halo);
      gl.uniform3f(uniforms.u_color, color[0] / 255, color[1] / 255, color[2] / 255);
      gl.uniform1i(
        uniforms.u_side,
        resolved.side === SIDE.DARK ? 0 : resolved.side === SIDE.LIGHT ? 1 : 2,
      );
      gl.uniform1i(uniforms.u_protectHighlights, resolved.protectHighlights ? 1 : 0);
    },
  });
  if (output)
    logFilterBackend(
      "Anime Rim Light",
      "WebGL2",
      `angle=${resolved.angle} width=${resolved.width}`,
    );
  return output ?? input;
};

export default defineFilter({
  name: "Anime Rim Light",
  func: animeRimLight,
  optionTypes,
  options: defaults,
  defaults,
  description:
    "Directional colored contour light for anime-style compositing and dramatic scene accents",
  requiresGL: true,
});
