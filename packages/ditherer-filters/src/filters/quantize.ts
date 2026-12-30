import { PALETTE } from "../constants/controlTypes";
import { nearest } from "../palettes/index";
import {
  cloneCanvas,
  resolvePaletteColorAlgorithm,
  logFilterBackend,
  srgbToLinearF,
} from "../utils/index";
import { RGB_NEAREST, RGB_APPROX } from "../constants/color";
import { defineFilter, type FilterOptionValues } from "./types";
import { applyPalettePassToCanvas, paletteIsIdentity } from "../palettes/backend";
import { renderColorsGL } from "../palettes/paletteGL";
import {
  drawPass,
  ensureTexture,
  getGLCtx,
  getQuadVAO,
  linkProgram,
  readoutToCanvas,
  resizeGLCanvas,
  uploadSourceTexture,
  type Program,
} from "../gl/index";

const MAX_GL_PALETTE = 64;

// GL path for user palette with RGB / RGB_APPROX distance — brute-force
// nearest-colour search over ≤64 palette entries per pixel, fully parallel.
const QUANTIZE_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_source;
uniform int   u_algo;          // 0 RGB_NEAREST, 1 RGB_APPROX
uniform int   u_linearize;
uniform int   u_count;
uniform vec3  u_palette[${MAX_GL_PALETTE}];    // sRGB 0..1
uniform vec3  u_paletteLin[${MAX_GL_PALETTE}]; // linearised 0..1

vec3 srgbToLinear(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
}

void main() {
  vec4 src = texture(u_source, v_uv);
  vec3 query = u_linearize == 1 ? srgbToLinear(src.rgb) : src.rgb;

  int best = 0;
  float bestD = 1e20;
  for (int i = 0; i < ${MAX_GL_PALETTE}; i++) {
    if (i >= u_count) break;
    vec3 p = u_linearize == 1 ? u_paletteLin[i] : u_palette[i];
    vec3 d = query - p;
    float dist;
    if (u_algo == 1) {
      vec3 q255 = query * 255.0;
      vec3 p255 = (u_linearize == 1 ? u_paletteLin[i] : u_palette[i]) * 255.0;
      float rm = (q255.r + p255.r) * 0.5;
      vec3 d255 = q255 - p255;
      dist = (2.0 + rm / 256.0) * d255.r * d255.r
           + 4.0 * d255.g * d255.g
           + (2.0 + (255.0 - rm) / 256.0) * d255.b * d255.b;
    } else {
      dist = dot(d, d);
    }
    if (dist < bestD) { bestD = dist; best = i; }
  }

  vec3 picked = u_palette[0];
  for (int i = 0; i < ${MAX_GL_PALETTE}; i++) {
    if (i == best) picked = u_palette[i];
  }
  fragColor = vec4(picked, src.a);
}
`;

type GLCache = { q: Program };
let _glCache: GLCache | null = null;
const initGLCache = (gl: WebGL2RenderingContext): GLCache => {
  if (_glCache) return _glCache;
  _glCache = {
    q: linkProgram(gl, QUANTIZE_FS, [
      "u_source",
      "u_algo",
      "u_linearize",
      "u_count",
      "u_palette",
      "u_paletteLin",
    ] as const),
  };
  return _glCache;
};

// Above the uniform limit the ordinary byte-buffer matcher would search
// in encoded RGB. Keep linear distances at full precision and copy the
// selected swatch unchanged, including very dark colors that round together.
function matchLinearRGB(input: HTMLCanvasElement, colors: number[][], algorithm: string) {
  const { width, height } = input;
  const light = (v: number) => srgbToLinearF(v) * 255;
  const places = colors.map(([r, g, b]) => [light(r), light(g), light(b)]);
  const matched = renderColorsGL(input, width, height, colors, algorithm, places, true);
  if (matched) {
    logFilterBackend("Quantize", "WebGL2", `${colors.length} linear RGB colors`);
    return matched;
  }
  const output = cloneCanvas(input, true);
  const context = output.getContext("2d");
  if (!context) return input;
  const image = context.getImageData(0, 0, width, height);
  const pixels = image.data;
  const approx = algorithm === RGB_APPROX;
  const greenWeight = approx ? 4 : 1;
  // Scan outward in green. In both RGB metrics the green term alone
  // bounds all remaining distances in that direction. Carry the original
  // index because equally close inks must still resolve in palette order.
  const sorted = places.map((rgb, i) => [...rgb, i]).sort((a, b) => a[1] - b[1]);
  const inks = Float64Array.from(sorted.flat());
  const first = new Uint32Array(256);
  for (let g = 0, k = 0; g < 256; g++) {
    while (k < inks.length && inks[k + 1] < light(g)) k += 4;
    first[g] = k;
  }
  // Cache repeated source colors without retaining a whole frame of keys.
  const keys = new Int32Array(65536).fill(-1);
  const matches = new Uint32Array(keys.length);
  for (let i = 0; i < pixels.length; i += 4) {
    const key = (pixels[i] << 16) | (pixels[i + 1] << 8) | pixels[i + 2];
    const slot = Math.imul(key, 0x9e3779b1) >>> 16;
    if (keys[slot] !== key) {
      const r = light(pixels[i]);
      const g = light(pixels[i + 1]);
      const b = light(pixels[i + 2]);
      const start = first[pixels[i + 1]];
      let best = 0,
        least = Infinity;
      for (let direction = -1; direction <= 1; direction += 2) {
        const from = direction < 0 ? start - 4 : start;
        for (let k = from; k >= 0 && k < inks.length; k += 4 * direction) {
          const dg = g - inks[k + 1];
          const green = greenWeight * dg * dg;
          if (green > least) break;
          const dr = r - inks[k],
            db = b - inks[k + 2];
          const red = (r + inks[k]) / 2;
          const score = approx
            ? (2 + red / 256) * dr * dr + green + (2 + (255 - red) / 256) * db * db
            : dr * dr + green + db * db;
          const index = inks[k + 3];
          if (score < least || (score === least && index < best)) {
            best = index;
            least = score;
          }
        }
      }
      keys[slot] = key;
      matches[slot] = best;
    }
    const ink = colors[matches[slot]];
    pixels[i] = ink[0];
    pixels[i + 1] = ink[1];
    pixels[i + 2] = ink[2];
  }
  context.putImageData(image, 0, 0);
  logFilterBackend("Quantize", "JS", `${colors.length} linear RGB colors`);
  return output;
}

export const optionTypes = {
  palette: { type: PALETTE, default: nearest, desc: "The colors to reduce the picture to" },
};

const defaults = {
  palette: { ...optionTypes.palette.default, options: { levels: 7 } },
};

type QuantizePaletteOptions = {
  levels?: number;
  colorDistanceAlgorithm?: string;
  colors?: number[][];
};

type QuantizeOptions = FilterOptionValues &
  typeof defaults & {
    _linearize?: boolean;
    palette?: typeof defaults.palette & {
      options?: QuantizePaletteOptions;
    };
  };

const quantize = (input: any, options: QuantizeOptions = defaults) => {
  const { palette } = options;
  const W = input.width,
    H = input.height;
  const algo = resolvePaletteColorAlgorithm(palette);
  const paletteOpts = palette.options as { colors?: number[][]; levels?: number } | undefined;
  const colors = paletteOpts?.colors;

  const rgb = algo === RGB_NEAREST || algo === RGB_APPROX;
  if (rgb && Array.isArray(colors) && colors.length > MAX_GL_PALETTE && options._linearize)
    return matchLinearRGB(input, colors, algo);

  // Keep the small shader available on devices with fewer uniform vectors.
  if (rgb && Array.isArray(colors) && colors.length > 0 && colors.length <= MAX_GL_PALETTE) {
    const ctx = getGLCtx();
    if (!ctx) return input;
    const { gl, canvas } = ctx;
    const cache = initGLCache(gl);
    const vao = getQuadVAO(gl);
    resizeGLCanvas(canvas, W, H);
    const sourceTex = ensureTexture(gl, "quantize:source", W, H);
    uploadSourceTexture(gl, sourceTex, input);

    const palArr = new Float32Array(MAX_GL_PALETTE * 3);
    const palLin = new Float32Array(MAX_GL_PALETTE * 3);
    for (let i = 0; i < colors.length; i++) {
      const c = colors[i];
      palArr[i * 3] = (c[0] ?? 0) / 255;
      palArr[i * 3 + 1] = (c[1] ?? 0) / 255;
      palArr[i * 3 + 2] = (c[2] ?? 0) / 255;
      palLin[i * 3] = srgbToLinearF(c[0] ?? 0);
      palLin[i * 3 + 1] = srgbToLinearF(c[1] ?? 0);
      palLin[i * 3 + 2] = srgbToLinearF(c[2] ?? 0);
    }

    drawPass(
      gl,
      null,
      W,
      H,
      cache.q,
      () => {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, sourceTex.tex);
        gl.uniform1i(cache.q.uniforms.u_source, 0);
        gl.uniform1i(cache.q.uniforms.u_algo, algo === RGB_APPROX ? 1 : 0);
        gl.uniform1i(cache.q.uniforms.u_linearize, options._linearize ? 1 : 0);
        gl.uniform1i(cache.q.uniforms.u_count, colors.length);
        gl.uniform3fv(cache.q.uniforms.u_palette, palArr);
        gl.uniform3fv(cache.q.uniforms.u_paletteLin, palLin);
      },
      vao,
    );

    const rendered = readoutToCanvas(canvas, W, H);
    if (!rendered) return input;
    logFilterBackend(
      "Quantize",
      "WebGL2",
      `algo=${algo} colors=${colors.length}${options._linearize ? " linearized" : ""}`,
    );
    return rendered;
  }

  // Everything else (LEVELS palette, HSV_NEAREST, LAB_NEAREST, >64 colours)
  // goes through the shared CPU palette-pass primitive. paletteIsIdentity
  // returns true for the levels≥256 default; leave the canvas untouched then.
  if (paletteIsIdentity(palette)) {
    logFilterBackend("Quantize", "WebGL2", "identity palette");
    return input;
  }
  // On a copy: the pass writes in place, and the input can be the user's own picture.
  const out = applyPalettePassToCanvas(cloneCanvas(input, true), W, H, palette);
  logFilterBackend("Quantize", "WebGL2", `palettePass${algo ? ` algo=${algo}` : ""}`);
  return out ?? input;
};

export default defineFilter<QuantizeOptions>({
  name: "Quantize",
  func: quantize,
  options: defaults,
  optionTypes,
  defaults,
  requiresGL: true,
});
