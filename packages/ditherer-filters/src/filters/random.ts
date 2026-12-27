import { BOOL, PALETTE } from "../constants/controlTypes";

import { nearest } from "../palettes/index";
import { defineFilter, type FilterOptionValues } from "./types";

import {
  cloneCanvas,
  fillBufferPixel,
  logFilterBackend,
  logFilterWasmStatus,
} from "../utils/index";
import { linearToSrgb, srgbToLinear, SRGB_GLSL } from "./opticalConvolutionContracts";
import {
  DITHER_COLOR_UNIFORMS,
  DITHER_COLORS_GLSL,
  DITHER_LEVELS_GLSL,
  ditherColorsOf,
  pickDitherColor,
  pickDitherLevel,
  uploadDitherColors,
} from "./ditherLevelsContracts";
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

export const optionTypes = {
  grayscale: { type: BOOL, default: false, desc: "Apply same random value to all channels" },
  palette: { type: PALETTE, default: nearest, desc: "The colors to dither with" },
};

export const defaults = {
  grayscale: optionTypes.grayscale.default,
  palette: { ...optionTypes.palette.default, options: { levels: 2 } },
};

type RandomOptions = FilterOptionValues &
  typeof defaults & {
    _linearize?: boolean;
    _webglAcceleration?: boolean;
    _frameIndex?: number;
  };

const RANDOM_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_source;
uniform float u_levels;
uniform int   u_grayscale;
uniform bool  u_linear;
uniform uint  u_seed;
${SRGB_GLSL}
${DITHER_LEVELS_GLSL}
${DITHER_COLORS_GLSL}

float hash01(uvec2 p, uint channel) {
  uint h = u_seed + p.x * 374761393u + p.y * 668265263u + channel * 2246822519u;
  h = (h ^ (h >> 15u)) * 2246822519u;
  h = (h ^ (h >> 13u)) * 3266489917u;
  h ^= h >> 16u;
  return float(h >> 8u) / 16777216.0;
}

void main() {
  ivec2 size = textureSize(u_source, 0);
  ivec2 texel = ivec2(gl_FragCoord.xy);
  vec4 c = texelFetch(u_source, texel, 0);
  uvec2 p = uvec2(texel.x, size.y - 1 - texel.y);

  vec3 src = c.rgb;
  vec3 noise = vec3(hash01(p, 0u), hash01(p, 1u), hash01(p, 2u));
  if (u_grayscale == 1) {
    vec3 light = u_linear ? oc_srgbToLinear(src) : src;
    vec3 gray = vec3((light.r + light.g + light.b) / 3.0);
    src = u_linear ? oc_linearToSrgb(gray) : gray;
    noise = noise.rrr;
  }
  vec3 rgb = u_ditherCount > 0
    ? dl_pickColor(src, noise.r, u_linear)
    : dl_pickLevel(src, noise + 1e-6, vec3(max(u_levels, 2.0)), u_linear);
  fragColor = vec4(rgb, c.a);
}
`;

type Cache = { rand: Program };
let _cache: Cache | null = null;
const initCache = (gl: WebGL2RenderingContext): Cache => {
  if (_cache) return _cache;
  _cache = {
    rand: linkProgram(gl, RANDOM_FS, [
      "u_source",
      "u_levels",
      "u_grayscale",
      "u_linear",
      "u_seed",
      ...DITHER_COLOR_UNIFORMS,
    ] as const),
  };
  return _cache;
};

const hash32 = (value: number) => {
  let x = value >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
  return (x ^ (x >>> 16)) >>> 0;
};

const random = (input: any, options: RandomOptions = defaults) => {
  const linearize = options._linearize === true;
  const palette = options.palette ?? defaults.palette;
  const levels = (palette as { options?: { levels?: number } }).options?.levels ?? 2;
  const colors = ditherColorsOf(palette);
  // New grain for each frame of a video, and always the same for a still.
  const seed = hash32((options._frameIndex ?? 0) + 1);
  const W = input.width;
  const H = input.height;

  if (glAvailable() && options._webglAcceleration !== false) {
    const ctx = getGLCtx();
    if (ctx) {
      const { gl, canvas } = ctx;
      const cache = initCache(gl);
      const vao = getQuadVAO(gl);
      resizeGLCanvas(canvas, W, H);
      const sourceTex = ensureTexture(gl, "random:source", W, H);
      uploadSourceTexture(gl, sourceTex, input);

      drawPass(
        gl,
        null,
        W,
        H,
        cache.rand,
        () => {
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, sourceTex.tex);
          gl.uniform1i(cache.rand.uniforms.u_source, 0);
          gl.uniform1f(cache.rand.uniforms.u_levels, levels);
          uploadDitherColors(gl, cache.rand.uniforms, colors);
          gl.uniform1i(cache.rand.uniforms.u_grayscale, options.grayscale ? 1 : 0);
          gl.uniform1i(cache.rand.uniforms.u_linear, linearize ? 1 : 0);
          gl.uniform1ui(cache.rand.uniforms.u_seed, seed);
        },
        vao,
      );

      const rendered = readoutToCanvas(canvas, W, H);
      if (rendered) {
        logFilterBackend(
          "Random",
          "WebGL2",
          `${colors ? `colors=${colors.length}` : `levels=${levels}`}${linearize ? " linearized" : ""}`,
        );
        return rendered;
      }
    }
  }

  logFilterWasmStatus("Random", false, "fallback JS");
  const output = cloneCanvas(input, false);

  const inputCtx = input.getContext("2d");
  const outputCtx = output.getContext("2d");

  if (!inputCtx || !outputCtx) {
    return input;
  }

  const buf = inputCtx.getImageData(0, 0, input.width, input.height).data;

  for (let i = 0; i < buf.length; i += 4) {
    const noise = [0, 1, 2].map(
      (ch) => hash32(seed + (i + (options.grayscale ? 0 : ch))) / 2 ** 32,
    );
    let rgb = [buf[i] / 255, buf[i + 1] / 255, buf[i + 2] / 255];
    if (options.grayscale) {
      const light = linearize ? rgb.map(srgbToLinear) : rgb;
      const mean = (light[0] + light[1] + light[2]) / 3;
      const gray = linearize ? linearToSrgb(mean) : mean;
      rgb = [gray, gray, gray];
    }
    const out = colors
      ? pickDitherColor(rgb, noise[0], colors, linearize)
      : rgb.map((value, ch) => pickDitherLevel(value, noise[ch] + 1e-6, levels, linearize) * 255);
    fillBufferPixel(buf, i, out[0], out[1], out[2], buf[i + 3]);
  }

  outputCtx.putImageData(new ImageData(buf, output.width, output.height), 0, 0);
  return output;
};

export default defineFilter<RandomOptions>({
  name: "Random",
  func: random,
  options: defaults,
  optionTypes,
  defaults,
});
