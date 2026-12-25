import { PALETTE, RANGE } from "../constants/controlTypes";
import { nearest } from "../palettes/index";
import { logFilterBackend } from "../utils/index";
import { applyPalettePassToCanvas, paletteIsIdentity } from "../palettes/backend";
import { renderGLSinglePass } from "../utils/glSinglePass";
import { defineFilter } from "./types";

// Leaves become dabs of paint, each of one color. Small dabs lie over large ones.
const fragmentShader = `#version 300 es
precision highp float;
uniform sampler2D u_source;
uniform vec2 u_res;
uniform float u_radius;
uniform float u_merge;
uniform float u_edge;
uniform float u_brush;
uniform float u_shadow;
in vec2 v_uv;
out vec4 fragColor;

float lum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

vec4 hash(uvec2 cell, uint layer) {
  uvec4 v = uvec4(cell, layer, cell.x ^ (cell.y << 7)) * 1664525u + 1013904223u;
  v.x += v.y * v.w; v.y += v.z * v.x; v.z += v.x * v.y; v.w += v.y * v.z;
  v ^= v >> 16u;
  v.x += v.y * v.w; v.y += v.z * v.x; v.z += v.x * v.y; v.w += v.y * v.z;
  return vec4(v >> 8u) / 16777215.0;
}

// Greens and autumn colors, but not skin, which is paler and redder.
float leaf(vec3 c) {
  float high = max(c.r, max(c.g, c.b));
  float saturation = high > 0.0 ? (high - min(c.r, min(c.g, c.b))) / high : 0.0;
  float green = smoothstep(-0.02, 0.1, c.g - max(c.r * 0.9, c.b * 0.95));
  float autumn = smoothstep(0.12, 0.35, min(c.r, c.g) - c.b) * smoothstep(0.35, 0.6, saturation);
  return smoothstep(0.08, 0.25, saturation) * max(green, autumn * 0.8);
}

vec3 paintAt(vec2 px, float size) {
  vec2 p = size * 0.45 / u_res;
  vec2 uv = clamp(px / u_res, 0.5 / u_res, 1.0 - 0.5 / u_res);
  return (texture(u_source, uv).rgb * 2.0
    + texture(u_source, uv + vec2(p.x, 0.0)).rgb + texture(u_source, uv - vec2(p.x, 0.0)).rgb
    + texture(u_source, uv + vec2(0.0, p.y)).rgb + texture(u_source, uv - vec2(0.0, p.y)).rgb) / 6.0;
}

// The dab on top at a place: its center, and how much of it covers the pixel.
vec3 dab(vec2 px, float size, uint layer) {
  vec2 cell = floor(px / size);
  vec3 found = vec3(px, 0.0);
  float top = -1.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 at = cell + vec2(float(x), float(y));
    vec4 h = hash(uvec2(ivec2(at) + 4096), layer);
    if (h.w <= top) continue;
    vec2 center = (at + 0.15 + h.xy * 0.7) * size;
    float angle = h.z * 6.2831853;
    vec2 d = mat2(cos(angle), -sin(angle), sin(angle), cos(angle)) * (px - center) / size;
    // Pointed like a leaf, or like the mark of a round brush.
    float r = length(d * vec2(0.95, 1.75)) + 0.1 * sin(atan(d.y, d.x) * 5.0 + h.x * 6.0) * length(d);
    float cover = 1.0 - smoothstep(0.86 - 1.2 / size, 0.86, r);
    if (cover > 0.5) { top = h.w; found = vec3(center, 1.0); }
  }
  return found;
}

void main() {
  vec2 px = v_uv * u_res;
  vec4 source = texture(u_source, v_uv);
  float size = u_radius * 2.4 + 2.0;
  vec3 paint = paintAt(px, size);
  vec3 large = dab(px, size * 1.7, 1u);
  if (large.z > 0.0) paint = paintAt(large.xy, size * 1.4);
  vec3 small = dab(px, size, 2u);
  if (small.z > 0.0) {
    vec3 color = paintAt(small.xy, size * 0.6);
    // Only the light catches single leaves. Shadows stay one mass.
    if (lum(color) > lum(paint) - 0.02) paint = color;
  }

  float value = lum(paint);
  float steps = mix(24.0, 5.0, u_brush);
  float stepped = (floor(value * steps) + 0.5) / steps;
  vec3 painted = paint * mix(1.0, stepped / max(value, 0.02), 0.85);
  // Cool, deep shadows and warm tips.
  painted = mix(painted, painted * vec3(0.72, 0.92, 1.05), u_shadow * (1.0 - smoothstep(0.1, 0.4, value)));
  painted = mix(painted, painted * vec3(1.1, 1.05, 0.86), smoothstep(0.35, 0.75, value) * 0.6);
  painted = mix(vec3(lum(painted)), painted, 1.0 + 0.35 * u_brush);

  float mask = max(leaf(paint), leaf(source.rgb) * 0.6);
  // A dab must not cross onto something of another color.
  vec3 delta = paint - paintAt(px, size * 0.5);
  mask *= 1.0 - u_edge * smoothstep(0.12, 0.35, length(delta));
  fragColor = vec4(clamp(mix(source.rgb, painted, clamp(mask * u_merge, 0.0, 1.0)), 0.0, 1.0), source.a);
}`;

export const optionTypes = {
  radius: {
    type: RANGE,
    range: [1, 12],
    step: 1,
    default: 4,
    desc: "Size of the dabs of paint",
  },
  regionMerge: {
    type: RANGE,
    range: [0, 1],
    step: 0.05,
    default: 1,
    desc: "How much of the leaves is painted over",
  },
  edgePreserve: {
    type: RANGE,
    range: [0, 1],
    step: 0.05,
    default: 0.7,
    desc: "Keep the paint inside the leaves, away from what stands before them",
  },
  brushiness: {
    type: RANGE,
    range: [0, 1],
    step: 0.05,
    default: 0.5,
    desc: "Fewer steps of light and purer colors, like gouache",
  },
  shadowRetention: {
    type: RANGE,
    range: [0, 1],
    step: 0.05,
    default: 0.6,
    desc: "Turn the shadows between the leaves cool and deep",
  },
  palette: { type: PALETTE, default: nearest, desc: "Optional output palette quantization" },
};

export const defaults = {
  radius: optionTypes.radius.default,
  regionMerge: optionTypes.regionMerge.default,
  edgePreserve: optionTypes.edgePreserve.default,
  brushiness: optionTypes.brushiness.default,
  shadowRetention: optionTypes.shadowRetention.default,
  palette: { ...optionTypes.palette.default, options: { levels: 256 } },
};

const foliageSimplifier = (input: any, options = defaults) => {
  const { radius, regionMerge, edgePreserve, brushiness, shadowRetention, palette } = {
    ...defaults,
    ...options,
  };
  const { width, height } = input;
  const rendered = renderGLSinglePass({
    source: input,
    width,
    height,
    key: "foliage-dabs",
    fragmentShader,
    uniformNames: ["u_radius", "u_merge", "u_edge", "u_brush", "u_shadow"],
    setUniforms: (gl, uniforms) => {
      gl.uniform1f(uniforms.u_radius, radius);
      gl.uniform1f(uniforms.u_merge, regionMerge);
      gl.uniform1f(uniforms.u_edge, edgePreserve);
      gl.uniform1f(uniforms.u_brush, brushiness);
      gl.uniform1f(uniforms.u_shadow, shadowRetention);
    },
  });
  if (!rendered) return input;
  const out = paletteIsIdentity(palette)
    ? rendered
    : applyPalettePassToCanvas(rendered, width, height, palette);
  logFilterBackend("Foliage Simplifier", "WebGL2", `radius=${radius} merge=${regionMerge}`);
  return out ?? input;
};

export default defineFilter({
  name: "Foliage Simplifier",
  func: foliageSimplifier,
  optionTypes,
  options: defaults,
  defaults,
  requiresGL: true,
});
