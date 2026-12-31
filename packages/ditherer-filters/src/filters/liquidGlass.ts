import { ENUM, RANGE } from "../constants/controlTypes";
import {
  drawPass,
  ensureFloatTexture,
  ensureTexture,
  getGLCtx,
  getQuadVAO,
  linkProgram,
  readoutToCanvas,
  resizeGLCanvas,
  uploadSourceTexture,
  type Program,
} from "../gl/index";
import { logFilterBackend } from "../utils/index";
import { defineFilter, type FilterCanvas } from "./types";

const SHAPE = { DOCK: "DOCK", LENS: "LENS", TILES: "TILES", IMAGE: "IMAGE" };
const SHAPE_INDEX: Record<string, number> = {
  [SHAPE.DOCK]: 0,
  [SHAPE.LENS]: 1,
  [SHAPE.TILES]: 2,
  [SHAPE.IMAGE]: 3,
};

// The image-shaped glass follows brightness at this fraction of full size, which
// smooths the surface and keeps wide blurs cheap.
const FIELD_SCALE = 4;

const FIELD_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;
uniform sampler2D u_source;
uniform vec2 u_sourceRes;
void main() {
  float sum = 0.0;
  for (int y = 0; y < 4; y++) for (int x = 0; x < 4; x++) {
    vec2 offset = (vec2(float(x), float(y)) - 1.5) / u_sourceRes;
    vec4 c = texture(u_source, clamp(v_uv + offset, 0.0, 1.0));
    sum += dot(c.rgb, vec3(0.2126, 0.7152, 0.0722)) * c.a;
  }
  fragColor = vec4(sum / 16.0, 0.0, 0.0, 1.0);
}`;

const FIELD_BLUR_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;
uniform sampler2D u_field;
uniform vec2 u_step;
uniform float u_sigma;
void main() {
  float sum = 0.0, weights = 0.0;
  for (int i = -24; i <= 24; i++) {
    float w = exp(-float(i * i) / (2.0 * u_sigma * u_sigma));
    sum += texture(u_field, clamp(v_uv + u_step * float(i), 0.0, 1.0)).r * w;
    weights += w;
  }
  fragColor = vec4(sum / weights, 0.0, 0.0, 1.0);
}`;

const GLASS_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;
uniform sampler2D u_source;
uniform sampler2D u_field;
uniform vec2 u_res;
uniform int u_shape;
uniform float u_size;
uniform vec2 u_center;
uniform float u_level;
uniform float u_bezel;
uniform float u_refraction;
uniform float u_frost;
uniform float u_fringe;
uniform float u_shine;
uniform float u_tint;

float roundedBox(vec2 p, vec2 halfSize, float r) {
  vec2 q = abs(p) - halfSize + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}
// Joins two shapes with a neck, as drops do when they touch.
float merge(float a, float b, float k) {
  float h = max(k - abs(a - b), 0.0) / k;
  return min(a, b) - h * h * k * 0.25;
}

// Signed distance to the glass edge in pixels, negative inside.
float glass(vec2 px) {
  float unit = min(u_res.x, u_res.y);
  vec2 p = px - u_center * u_res;
  if (u_shape == 0) {
    float r = unit * u_size * 0.2;
    float bar = roundedBox(p + vec2(r * 1.25, 0.0), vec2(r * 2.9, r), r);
    float drop = length(p - vec2(r * 3.1, 0.0)) - r;
    return merge(bar, drop, r * 1.7);
  }
  if (u_shape == 1) {
    float r = unit * u_size * 0.5;
    return roundedBox(p, vec2(r), r * 0.62);
  }
  if (u_shape == 2) {
    float cell = max(12.0, unit * u_size * 0.5);
    vec2 q = mod(p + cell * 0.5, cell) - cell * 0.5;
    return roundedBox(q, vec2(cell * 0.46), cell * 0.17);
  }
  // Brightness rises across the edge, so dividing by its slope gives pixels.
  vec2 uv = px / u_res;
  float value = texture(u_field, uv).r;
  vec2 e = ${FIELD_SCALE}.0 / u_res;
  vec2 slope = vec2(
    texture(u_field, uv + vec2(e.x, 0.0)).r - texture(u_field, uv - vec2(e.x, 0.0)).r,
    texture(u_field, uv + vec2(0.0, e.y)).r - texture(u_field, uv - vec2(0.0, e.y)).r
  ) / ${FIELD_SCALE * 2}.0;
  // The floor keeps gentle peaks from creasing.
  float floorSlope = 1.6 / unit;
  return (u_level - value) / sqrt(dot(slope, slope) + floorSlope * floorSlope);
}

// Height of the glass, 0 at the edge and 1 once past the bezel. The curve is a
// squircle: steep at the rim and flat across the middle.
float height(vec2 px, float bezel) {
  float t = 1.0 - clamp(-glass(px) / bezel, 0.0, 1.0);
  return pow(max(1.0 - t * t * t * t, 0.0), 0.25);
}

float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

vec4 behind(vec2 px) {
  vec2 mirrored = u_res - abs(mod(px, 2.0 * u_res) - u_res);
  vec4 color = texture(u_source, clamp(mirrored / u_res, 0.0, 1.0));
  // Weighted by alpha, so see-through pixels do not add their black.
  return vec4(color.rgb * color.a, color.a);
}
// The colour of a weighted sample, or the pixel's own where there is nothing.
vec3 colorOf(vec4 weighted, vec4 own) {
  // How much is there, next to what this pixel has: an even haze is still a picture.
  float there = weighted.a / max(own.a, 0.01);
  return mix(own.rgb, weighted.rgb / max(weighted.a, 0.01), smoothstep(0.05, 0.6, there));
}
vec4 frosted(vec2 px, float radius) {
  if (radius < 0.5) return behind(px);
  vec4 sum = vec4(0.0);
  // Keep the sampling pattern stable when two refraction calculations
  // reach the same pixel with slightly different subpixel coordinates.
  float turn = hash(floor(px) + 0.5) * 6.2832;
  for (int i = 0; i < 16; i++) {
    float a = float(i) * 2.39996 + turn;
    sum += behind(px + vec2(cos(a), sin(a)) * radius * sqrt((float(i) + 0.5) / 16.0));
  }
  return sum / 16.0;
}

void main() {
  vec2 px = v_uv * u_res;
  vec4 plain = texture(u_source, v_uv);
  float unit = min(u_res.x, u_res.y);
  float bezel = max(2.0, u_bezel * unit * 0.1);
  float d = glass(px);
  float inside = clamp(0.5 - d, 0.0, 1.0);

  // A soft shadow lifts the glass off the image.
  float shadowDistance = glass(px + vec2(0.0, unit * 0.012));
  float shadow = 0.28 * exp(-max(shadowDistance, 0.0) / (unit * 0.02));
  vec3 outside = plain.rgb * (1.0 - shadow * u_shine);

  vec3 rgb = outside;
  if (inside > 0.0) {
    vec2 e = vec2(max(1.0, bezel * 0.04), 0.0);
    vec2 slope = vec2(
      height(px + e.xy, bezel) - height(px - e.xy, bezel),
      height(px + e.yx, bezel) - height(px - e.yx, bezel)
    ) / (2.0 * e.x) * bezel;
    vec3 normal = normalize(vec3(-slope, 1.0));
    vec3 ray = refract(vec3(0.0, 0.0, -1.0), normal, 1.0 / 1.5);
    float depth = height(px, bezel);
    // Travel through the glass to the image, which sits one bezel behind it.
    vec2 bend = ray.xy / max(0.2, -ray.z) * (depth + 0.6) * bezel * u_refraction;
    float blur = u_frost * unit * 0.03;
    vec3 seen;
    if (u_fringe > 0.0) {
      float spread = u_fringe * 0.16;
      seen = vec3(
        colorOf(frosted(px + bend * (1.0 - spread), blur), plain).r,
        colorOf(frosted(px + bend, blur), plain).g,
        colorOf(frosted(px + bend * (1.0 + spread), blur), plain).b
      );
    } else {
      seen = colorOf(frosted(px + bend, blur), plain);
    }

    // Vibrancy: livelier colour, then a tint that keeps the glass readable.
    float light = dot(seen, vec3(0.2126, 0.7152, 0.0722));
    seen = mix(vec3(light), seen, 1.0 + 0.25 * u_tint);
    seen = mix(seen, vec3(1.0), u_tint * 0.22);

    // The rim catches light on the side facing it and, more faintly, opposite.
    float rim = exp(-max(-d, 0.0) / max(1.0, bezel * 0.1));
    vec2 facing = length(slope) > 1e-4 ? -slope / length(slope) : vec2(0.0);
    float lit = dot(facing, normalize(vec2(-0.55, 0.84)));
    float edge = rim * (0.18 + 0.9 * pow(max(lit, 0.0), 2.0) + 0.5 * pow(max(-lit, 0.0), 2.0));
    vec3 glow = mix(vec3(1.0), colorOf(frosted(px + facing * bezel * 2.0, bezel), plain), 0.35);
    seen += glow * edge * u_shine;
    seen += u_shine * 0.07 * smoothstep(-0.4, 1.0, lit) * (1.0 - depth);
    rgb = mix(outside, clamp(seen, 0.0, 1.0), inside);
  }
  fragColor = vec4(rgb, plain.a);
}`;

export const glassSources = Object.freeze({
  glass: GLASS_FS,
  field: FIELD_FS,
  blur: FIELD_BLUR_FS,
  scale: FIELD_SCALE,
  shapes: Object.freeze(SHAPE_INDEX),
});

export function glassField(width: number, height: number, smoothness: number) {
  const fieldWidth = Math.max(1, Math.ceil(width / FIELD_SCALE));
  const fieldHeight = Math.max(1, Math.ceil(height / FIELD_SCALE));
  // The blur reaches 24 texels. Steps longer than one keep it wide on large images.
  const sigma = Math.max(0.6, smoothness * Math.min(fieldWidth, fieldHeight) * 0.07);
  const stride = Math.max(1, sigma / 8);
  return {
    fieldWidth,
    fieldHeight,
    stepX: stride / fieldWidth,
    stepY: stride / fieldHeight,
    sigma: sigma / stride,
  };
}

export const optionTypes = {
  shape: {
    type: ENUM,
    options: [
      { name: "Dock", value: SHAPE.DOCK, desc: "A pill and a drop that flow into each other." },
      { name: "Lens", value: SHAPE.LENS, desc: "One rounded square." },
      { name: "Tiles", value: SHAPE.TILES, desc: "Rounded squares across the whole image." },
      {
        name: "From image",
        value: SHAPE.IMAGE,
        desc: "Bright areas swell into drops of glass.",
      },
    ],
    default: SHAPE.DOCK,
    desc: "The outline of the glass",
  },
  size: {
    type: RANGE,
    range: [0.1, 1.5],
    step: 0.05,
    default: 0.75,
    desc: "Size of the glass",
    visibleWhen: (options: { shape?: string }) => options.shape !== SHAPE.IMAGE,
  },
  x: {
    type: RANGE,
    range: [0, 1],
    step: 0.01,
    default: 0.5,
    desc: "Position from left to right",
    visibleWhen: (options: { shape?: string }) => options.shape !== SHAPE.IMAGE,
  },
  y: {
    type: RANGE,
    range: [0, 1],
    step: 0.01,
    default: 0.5,
    desc: "Position from top to bottom",
    visibleWhen: (options: { shape?: string }) => options.shape !== SHAPE.IMAGE,
  },
  level: {
    type: RANGE,
    label: "From brightness",
    range: [0.05, 0.95],
    step: 0.01,
    default: 0.5,
    desc: "How bright an area must be to turn into glass",
    visibleWhen: (options: { shape?: string }) => options.shape === SHAPE.IMAGE,
  },
  smoothness: {
    type: RANGE,
    range: [0.1, 1],
    step: 0.05,
    default: 0.4,
    desc: "Higher rounds the image into fewer, larger drops",
    visibleWhen: (options: { shape?: string }) => options.shape === SHAPE.IMAGE,
  },
  bezel: {
    type: RANGE,
    range: [0.1, 2],
    step: 0.05,
    default: 0.7,
    desc: "Width of the curved rim, where the image bends most",
  },
  refraction: {
    type: RANGE,
    range: [0, 3],
    step: 0.05,
    default: 1.2,
    desc: "How far the glass bends what is behind it",
  },
  frost: {
    type: RANGE,
    range: [0, 1],
    step: 0.05,
    default: 0.1,
    desc: "Blurs what is seen through the glass",
  },
  fringe: {
    type: RANGE,
    range: [0, 1],
    step: 0.05,
    default: 0.35,
    desc: "Rainbow edges where red and blue bend apart",
  },
  shine: {
    type: RANGE,
    range: [0, 2],
    step: 0.05,
    default: 1,
    desc: "Strength of the bright rim and the shadow",
  },
  tint: {
    type: RANGE,
    range: [0, 1],
    step: 0.05,
    default: 0.3,
    desc: "Lightens the glass and enriches the colors in it",
  },
};

export const defaults = {
  shape: optionTypes.shape.default,
  size: optionTypes.size.default,
  x: optionTypes.x.default,
  y: optionTypes.y.default,
  level: optionTypes.level.default,
  smoothness: optionTypes.smoothness.default,
  bezel: optionTypes.bezel.default,
  refraction: optionTypes.refraction.default,
  frost: optionTypes.frost.default,
  fringe: optionTypes.fringe.default,
  shine: optionTypes.shine.default,
  tint: optionTypes.tint.default,
};

type Cache = { field: Program; blur: Program; glass: Program };
let _cache: Cache | null = null;
const initCache = (gl: WebGL2RenderingContext): Cache => {
  _cache ??= {
    field: linkProgram(gl, FIELD_FS, ["u_source", "u_sourceRes"] as const),
    blur: linkProgram(gl, FIELD_BLUR_FS, ["u_field", "u_step", "u_sigma"] as const),
    glass: linkProgram(gl, GLASS_FS, [
      "u_source",
      "u_field",
      "u_res",
      "u_shape",
      "u_size",
      "u_center",
      "u_level",
      "u_bezel",
      "u_refraction",
      "u_frost",
      "u_fringe",
      "u_shine",
      "u_tint",
    ] as const),
  };
  return _cache;
};

const liquidGlass = (input: FilterCanvas, options: Partial<typeof defaults> = defaults) => {
  const o = { ...defaults, ...options };
  const context = getGLCtx();
  if (!context) return input;
  const { gl, canvas } = context;
  const { width, height } = input;
  const programs = initCache(gl);
  const vao = getQuadVAO(gl);
  resizeGLCanvas(canvas, width, height);
  const source = ensureTexture(gl, "liquidGlass:source", width, height);
  uploadSourceTexture(gl, source, input);
  // Smooth sampling: refraction and the surface fall between pixels.
  const smooth = (texture: WebGLTexture) => {
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  };
  smooth(source.tex);

  let field = source;
  if (o.shape === SHAPE.IMAGE) {
    const { fieldWidth, fieldHeight, stepX, stepY, sigma } = glassField(
      width,
      height,
      o.smoothness,
    );
    const pool = (name: string) =>
      ensureFloatTexture(gl, `liquidGlass:${name}`, fieldWidth, fieldHeight) ??
      ensureTexture(gl, `liquidGlass:${name}8`, fieldWidth, fieldHeight);
    const [first, second] = [pool("fieldA"), pool("fieldB")];
    smooth(first.tex);
    smooth(second.tex);
    gl.activeTexture(gl.TEXTURE0);
    drawPass(
      gl,
      first,
      fieldWidth,
      fieldHeight,
      programs.field,
      () => {
        gl.bindTexture(gl.TEXTURE_2D, source.tex);
        gl.uniform1i(programs.field.uniforms.u_source, 0);
        gl.uniform2f(programs.field.uniforms.u_sourceRes, width, height);
      },
      vao,
    );
    for (const [from, to, x, y] of [
      [first, second, stepX, 0],
      [second, first, 0, stepY],
    ] as const) {
      drawPass(
        gl,
        to,
        fieldWidth,
        fieldHeight,
        programs.blur,
        () => {
          gl.bindTexture(gl.TEXTURE_2D, from.tex);
          gl.uniform1i(programs.blur.uniforms.u_field, 0);
          gl.uniform2f(programs.blur.uniforms.u_step, x, y);
          gl.uniform1f(programs.blur.uniforms.u_sigma, sigma);
        },
        vao,
      );
    }
    field = first;
  }

  drawPass(
    gl,
    null,
    width,
    height,
    programs.glass,
    () => {
      const u = programs.glass.uniforms;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, source.tex);
      gl.uniform1i(u.u_source, 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, field.tex);
      gl.uniform1i(u.u_field, 1);
      gl.uniform2f(u.u_res, width, height);
      gl.uniform1i(u.u_shape, SHAPE_INDEX[o.shape] ?? 0);
      gl.uniform1f(u.u_size, o.size);
      gl.uniform2f(u.u_center, o.x, 1 - o.y);
      gl.uniform1f(u.u_level, o.level);
      gl.uniform1f(u.u_bezel, o.bezel);
      gl.uniform1f(u.u_refraction, o.refraction);
      gl.uniform1f(u.u_frost, o.frost);
      gl.uniform1f(u.u_fringe, o.fringe);
      gl.uniform1f(u.u_shine, o.shine);
      gl.uniform1f(u.u_tint, o.tint);
    },
    vao,
  );
  const rendered = readoutToCanvas(canvas, width, height);
  if (!rendered) return input;
  logFilterBackend("Liquid Glass", "WebGL2", o.shape);
  return rendered;
};

export default defineFilter({
  name: "Liquid Glass",
  func: liquidGlass,
  optionTypes,
  options: defaults,
  defaults,
  description: "Clear glass that bends, magnifies and tints the image behind it",
  requiresGL: true,
});
