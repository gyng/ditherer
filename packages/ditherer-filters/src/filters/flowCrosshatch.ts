import { RANGE, BOOL, COLOR, PALETTE } from "../constants/controlTypes";
import { nearest } from "../palettes/index";
import { defineFilter } from "./types";
import { cloneCanvas, logFilterBackend, logFilterWasmStatus } from "../utils/index";
import { applyPalettePassToCanvas, paletteIsIdentity } from "../palettes/backend";
import {
  drawPass,
  ensureTexture,
  getGLCtx,
  getQuadVAO,
  glAvailable,
  linkProgram,
  readoutToCanvas,
  resizeGLCanvas,
  uploadSourceTexture,
  type Program,
} from "../gl/index";

// Crosshatching that follows the image's edge flow rather than a fixed
// angle — gives ink strokes the right anatomical direction (a cheek's
// shading curves around the cheekbone, hair flows along its strands, etc.).
// Two hatch layers at perpendicular orientations, stacked by darkness.
//
// Pass 1 finds the direction of the flow. Pass 2 follows it from each pixel
// and adds up noise on the way, which gives streaks along the flow, and inks
// the strongest of them. Ruled lines turned by the angle of each pixel would
// not do: far from the corner the least change of angle moves them by whole
// lines, so that only noise is left.

export const FLOW_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_source;
uniform vec2 u_res;

float lum(vec2 at) {
  return dot(texture(u_source, at / u_res).rgb, vec3(0.2126, 0.7152, 0.0722));
}

void main() {
  vec2 p = v_uv * u_res;
  // Where nothing gives a direction, the strokes run diagonally.
  vec2 tensor = vec2(0.0, 0.006);
  for (int j = -2; j <= 2; j++) {
    for (int i = -2; i <= 2; i++) {
      vec2 q = p + vec2(i, j) * 4.0;
      vec2 g = vec2(lum(q + vec2(1.5, 0.0)) - lum(q - vec2(1.5, 0.0)),
                    lum(q + vec2(0.0, 1.5)) - lum(q - vec2(0.0, 1.5)));
      float w = exp(-0.2 * float(i * i + j * j));
      // Twice the angle, turned by 90 degrees from the gradient to the contour.
      tensor += vec2(g.y * g.y - g.x * g.x, -2.0 * g.x * g.y) * w;
    }
  }
  fragColor = vec4(normalize(tensor + vec2(1e-7, 0.0)) * 0.5 + 0.5, 0.0, 1.0);
}
`;

export const HATCH_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_source;
uniform sampler2D u_flow;
uniform vec2  u_res;
uniform float u_grain;    // width of a stroke
uniform float u_reach;    // half its length, in steps
uniform float u_rarity;   // how strong a streak must be, in deviations
uniform vec3  u_inkColor;
uniform vec3  u_paperColor;
uniform float u_t1;       // luminance threshold for 1st hatch layer
uniform float u_t2;       // threshold for the perpendicular 2nd layer
uniform int   u_preserveColor;
uniform float u_levels;

float lum(vec3 c) { return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b; }

float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x),
             mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}

vec2 flowAt(vec2 p, float turned) {
  vec2 twice = texture(u_flow, p / u_res).rg * 2.0 - 1.0;
  float angle = 0.5 * atan(twice.y, twice.x + 1e-6) + turned * 1.57079633;
  return vec2(cos(angle), sin(angle));
}

// Noise along the flow through p, with a mean of 0 and a deviation near 1.
float streak(vec2 p, float turned) {
  vec2 seed = vec2(17.0 + 60.0 * turned, 5.0);
  float sum = noise(p / u_grain + seed) - 0.5, power = 1.0;
  vec2 start = flowAt(p, turned);
  for (int side = 0; side < 2; side++) {
    vec2 at = p, before = side == 0 ? start : -start;
    for (int i = 1; i <= 12; i++) {
      if (float(i) > u_reach) break;
      vec2 dir = flowAt(at, turned);
      if (dot(dir, before) < 0.0) dir = -dir;
      before = dir;
      at += dir * u_grain;
      float w = 1.0 - float(i) / (u_reach + 1.0);
      sum += (noise(at / u_grain + seed) - 0.5) * w;
      power += w * w;
    }
  }
  // Interpolated noise deviates by about 0.2.
  return sum / (0.2 * sqrt(power));
}

// Ink where the streak is stronger than its tone asks for. Thinner strokes
// remain where the tone gets lighter.
float strokes(vec2 p, float turned, float amount) {
  if (amount <= 0.0) return 0.0;
  float limit = u_rarity + (1.0 - amount) * 2.0;
  return smoothstep(limit - 0.2, limit + 0.2, streak(p, turned));
}

void main() {
  vec2 px = v_uv * u_res;
  float x = floor(px.x);
  float y = u_res.y - 1.0 - floor(px.y);
  vec2 suv = vec2((x + 0.5) / u_res.x, 1.0 - (y + 0.5) / u_res.y);
  vec3 src = texture(u_source, suv).rgb;
  float L = lum(src);

  // Darker areas get both hatch layers; mid tones only one; bright tones none.
  float layer1 = 1.0 - smoothstep(u_t1 - 0.05, u_t1 + 0.05, L);
  float layer2 = 1.0 - smoothstep(u_t2 - 0.05, u_t2 + 0.05, L);
  float ink = max(strokes(px, 0.0, layer1), strokes(px, 1.0, layer2));

  vec3 paper = u_preserveColor == 1 ? src : u_paperColor / 255.0;
  vec3 inkC = u_inkColor / 255.0;
  vec3 rgb = mix(paper, inkC, ink);
  rgb = clamp(rgb, 0.0, 1.0);
  if (u_levels > 1.5) {
    float q = u_levels - 1.0;
    rgb = floor(rgb * q + 0.5) / q;
  }
  fragColor = vec4(rgb, texture(u_source, v_uv).a);
}
`;

export const optionTypes = {
  spacing: {
    type: RANGE,
    range: [2, 30],
    step: 0.5,
    default: 6,
    desc: "Average space between hatch strokes (px)",
  },
  thickness: {
    type: RANGE,
    label: "Line thickness",
    range: [0.5, 5],
    step: 0.1,
    default: 1.2,
    desc: "Hatch stroke thickness (px)",
  },
  t1: {
    type: RANGE,
    range: [0, 1],
    step: 0.01,
    default: 0.7,
    desc: "Luminance threshold for primary hatch",
  },
  t2: {
    type: RANGE,
    range: [0, 1],
    step: 0.01,
    default: 0.35,
    desc: "Luminance threshold for cross-hatch (shadow layer)",
  },
  inkColor: { type: COLOR, default: [20, 22, 28], desc: "Ink colour" },
  paperColor: {
    type: COLOR,
    default: [245, 240, 228],
    desc: "Paper colour (when not preserving source)",
  },
  preserveColor: {
    type: BOOL,
    default: false,
    desc: "Keep source colour as the paper (ink strokes over photo) instead of flat paper",
  },
  palette: { type: PALETTE, default: nearest, desc: "Optional output palette and quantization" },
};

export const defaults = {
  spacing: optionTypes.spacing.default,
  thickness: optionTypes.thickness.default,
  t1: optionTypes.t1.default,
  t2: optionTypes.t2.default,
  inkColor: optionTypes.inkColor.default,
  paperColor: optionTypes.paperColor.default,
  preserveColor: optionTypes.preserveColor.default,
  palette: { ...optionTypes.palette.default, options: { levels: 256 } },
};

// The deviations that the given part of a normal distribution lies above.
const rarityOf = (part: number): number => {
  const p = Math.max(1e-3, Math.min(0.5, part));
  const t = Math.sqrt(-2 * Math.log(p));
  return t - (2.30753 + 0.27061 * t) / (1 + 0.99229 * t + 0.04481 * t * t);
};

export function hatchStrokes(spacing: number, thickness: number) {
  const grain = Math.max(1, thickness);
  const reach = Math.max(3, Math.min(12, Math.round((spacing * 2) / grain)));
  return { grain, reach, rarity: rarityOf(thickness / spacing) };
}

type Cache = { flow: Program; hatch: Program };
let _cache: Cache | null = null;
const initCache = (gl: WebGL2RenderingContext): Cache => {
  if (_cache) return _cache;
  _cache = {
    flow: linkProgram(gl, FLOW_FS, ["u_source", "u_res"] as const),
    hatch: linkProgram(gl, HATCH_FS, [
      "u_source",
      "u_res",
      "u_flow",
      "u_grain",
      "u_reach",
      "u_rarity",
      "u_inkColor",
      "u_paperColor",
      "u_t1",
      "u_t2",
      "u_preserveColor",
      "u_levels",
    ] as const),
  };
  return _cache;
};

const flowCrosshatch = (input: any, options = defaults) => {
  const { spacing, thickness, t1, t2, inkColor, paperColor, preserveColor, palette } = options;
  const W = input.width,
    H = input.height;

  if (glAvailable() && (options as { _webglAcceleration?: boolean })._webglAcceleration !== false) {
    const ctx = getGLCtx();
    if (ctx) {
      const { gl, canvas } = ctx;
      const cache = initCache(gl);
      const vao = getQuadVAO(gl);
      resizeGLCanvas(canvas, W, H);
      const sourceTex = ensureTexture(gl, "flowCrosshatch:source", W, H);
      uploadSourceTexture(gl, sourceTex, input);

      // The flow is smooth, so a third of the size will do.
      const flowTex = ensureTexture(
        gl,
        "flowCrosshatch:flow",
        Math.max(1, Math.ceil(W / 3)),
        Math.max(1, Math.ceil(H / 3)),
      );
      gl.bindTexture(gl.TEXTURE_2D, flowTex.tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      drawPass(
        gl,
        flowTex,
        flowTex.w,
        flowTex.h,
        cache.flow,
        () => {
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, sourceTex.tex);
          gl.uniform1i(cache.flow.uniforms.u_source, 0);
          gl.uniform2f(cache.flow.uniforms.u_res, W, H);
        },
        vao,
      );

      drawPass(
        gl,
        null,
        W,
        H,
        cache.hatch,
        () => {
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, sourceTex.tex);
          gl.uniform1i(cache.hatch.uniforms.u_source, 0);
          gl.uniform2f(cache.hatch.uniforms.u_res, W, H);
          gl.activeTexture(gl.TEXTURE1);
          gl.bindTexture(gl.TEXTURE_2D, flowTex.tex);
          gl.uniform1i(cache.hatch.uniforms.u_flow, 1);
          const { grain, reach, rarity } = hatchStrokes(spacing, thickness);
          gl.uniform1f(cache.hatch.uniforms.u_grain, grain);
          gl.uniform1f(cache.hatch.uniforms.u_reach, reach);
          gl.uniform1f(cache.hatch.uniforms.u_rarity, rarity);
          gl.uniform3f(cache.hatch.uniforms.u_inkColor, inkColor[0], inkColor[1], inkColor[2]);
          gl.uniform3f(
            cache.hatch.uniforms.u_paperColor,
            paperColor[0],
            paperColor[1],
            paperColor[2],
          );
          gl.uniform1f(cache.hatch.uniforms.u_t1, t1);
          gl.uniform1f(cache.hatch.uniforms.u_t2, t2);
          gl.uniform1i(cache.hatch.uniforms.u_preserveColor, preserveColor ? 1 : 0);
          const identity = paletteIsIdentity(palette);
          const pOpts = (palette as { options?: { levels?: number } }).options;
          gl.uniform1f(cache.hatch.uniforms.u_levels, identity ? (pOpts?.levels ?? 256) : 256);
        },
        vao,
      );

      const rendered = readoutToCanvas(canvas, W, H);
      if (rendered) {
        const identity = paletteIsIdentity(palette);
        const out = identity ? rendered : applyPalettePassToCanvas(rendered, W, H, palette);
        if (out) {
          logFilterBackend(
            "Flow Crosshatch",
            "WebGL2",
            `spacing=${spacing}${identity ? "" : "+palettePass"}`,
          );
          return out;
        }
      }
    }
  }
  logFilterWasmStatus("Flow Crosshatch", false, "needs WebGL2");
  return cloneCanvas(input, true);
};

export default defineFilter({
  name: "Flow Crosshatch",
  func: flowCrosshatch,
  optionTypes,
  options: defaults,
  defaults,
  description:
    "Crosshatch ink strokes that follow the image's edge flow — hair curves along its strands, cheeks around the cheekbone, instead of a fixed global angle",
  noWASM: "Tangent-field hatching at 1280×720 needs the GPU.",
});
