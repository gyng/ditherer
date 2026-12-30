import { sourcePixels } from "../utils/sourcePixels";
import { COLOR, ENUM, PALETTE, RANGE } from "../constants/controlTypes";
import { nearest } from "../palettes/index";
import { applyPalettePassToCanvas, paletteIsIdentity } from "../palettes/backend";
import {
  drawPass,
  ensureFloatTexture,
  ensureTexture,
  getGLCtx,
  getQuadVAO,
  glAvailable,
  linkProgram,
  readoutToCanvas,
  resizeGLCanvas,
  uploadSourceTexture,
  type Program,
  type TexEntry,
} from "../gl/index";
import {
  clamp,
  cloneCanvas,
  fillBufferPixel,
  getBufferIndex,
  logFilterBackend,
  logFilterWasmStatus,
  rgba,
  srgbPaletteGetColor,
} from "../utils/index";
import { computeLuminance, sobelEdges } from "../utils/edges";
import { defineFilter } from "./types";

const EDGE_SOURCE = { XDOG: "XDOG", SOBEL: "SOBEL", LAPLACIAN: "LAPLACIAN" } as const;
const RENDER_MODE = { SOLID: "SOLID", OVERLAY: "OVERLAY" } as const;

const laplacianEdges = (lum: Float32Array, W: number, H: number) => {
  const out = new Float32Array(W * H);
  for (let y = 1; y < H - 1; y += 1) {
    for (let x = 1; x < W - 1; x += 1) {
      const index = y * W + x;
      out[index] = Math.abs(
        lum[index - 1]! + lum[index + 1]! + lum[index - W]! + lum[index + W]! - lum[index]! * 4,
      );
    }
  }
  return out;
};

const thresholdMap = (magnitude: Float32Array, threshold: number) => {
  const out = new Uint8Array(magnitude.length);
  for (let index = 0; index < magnitude.length; index += 1) {
    out[index] = magnitude[index]! >= threshold ? 1 : 0;
  }
  return out;
};

const dilate = (edgeMap: Uint8Array, W: number, H: number, lineWidth: number) => {
  const out = new Uint8Array(W * H);
  const radius = Math.max(0, (lineWidth - 1) / 2);
  const extent = Math.ceil(radius);
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      if (edgeMap[y * W + x] === 0) continue;
      for (let dy = -extent; dy <= extent; dy += 1) {
        for (let dx = -extent; dx <= extent; dx += 1) {
          if (Math.hypot(dx, dy) > radius + 0.35) continue;
          const nx = x + dx,
            ny = y + dy;
          if (nx >= 0 && nx < W && ny >= 0 && ny < H) out[ny * W + nx] = 1;
        }
      }
    }
  }
  return out;
};

export const optionTypes = {
  source: {
    type: ENUM,
    options: [
      {
        name: "XDoG clean lines",
        value: EDGE_SOURCE.XDOG,
        desc: "Clean lines that ignore fine texture.",
      },
      { name: "Sobel", value: EDGE_SOURCE.SOBEL },
      { name: "Laplacian", value: EDGE_SOURCE.LAPLACIAN },
    ],
    default: EDGE_SOURCE.XDOG,
    desc: "Line extractor: multi-scale XDoG suppresses texture; legacy modes retain saved-chain compatibility",
  },
  threshold: {
    type: RANGE,
    range: [5, 180],
    step: 1,
    default: 74,
    desc: "Minimum structural edge strength that becomes an ink line",
  },
  sigma: {
    type: RANGE,
    range: [0.5, 4],
    step: 0.1,
    default: 1.15,
    desc: "Fine Gaussian scale used by XDoG line extraction",
  },
  scaleRatio: {
    type: RANGE,
    range: [1.2, 4],
    step: 0.1,
    default: 2.2,
    desc: "Ratio between XDoG fine and coarse Gaussian scales",
  },
  lineSoftness: {
    type: RANGE,
    range: [4, 80],
    step: 1,
    default: 34,
    desc: "Soft-threshold slope of XDoG ink edges",
  },
  textureSuppression: {
    type: RANGE,
    range: [0, 1],
    step: 0.05,
    default: 0.62,
    desc: "Remove specks and short marks that texture leaves, and join broken lines",
  },
  lineWidth: {
    type: RANGE,
    range: [0.1, 4],
    step: 0.1,
    default: 1,
    desc: "Thickness of the final ink contour",
  },
  lineColor: { type: COLOR, default: [34, 25, 31], desc: "Ink line color" },
  colorTrace: {
    type: RANGE,
    range: [0, 1],
    step: 0.05,
    default: 0.4,
    desc: "Color the lines like what they surround, as skin and hair have in animation",
  },
  renderMode: {
    type: ENUM,
    options: [
      { name: "Overlay", value: RENDER_MODE.OVERLAY, desc: "Draws the lines over the image." },
      { name: "Solid", value: RENDER_MODE.SOLID, desc: "Shows only the lines." },
    ],
    default: RENDER_MODE.OVERLAY,
    desc: "Composite lines over the source or render a standalone line drawing",
  },
  overlayMix: {
    type: RANGE,
    range: [0, 1],
    step: 0.05,
    default: 0.85,
    desc: "Opacity of ink over the source in Overlay mode",
  },
  bgColor: { type: COLOR, default: [255, 255, 255], desc: "Paper color used by Solid mode" },
  palette: { type: PALETTE, default: nearest, desc: "Optional output palette quantization" },
};

export const defaults = {
  source: optionTypes.source.default,
  threshold: optionTypes.threshold.default,
  sigma: optionTypes.sigma.default,
  scaleRatio: optionTypes.scaleRatio.default,
  lineSoftness: optionTypes.lineSoftness.default,
  textureSuppression: optionTypes.textureSuppression.default,
  lineWidth: optionTypes.lineWidth.default,
  lineColor: optionTypes.lineColor.default,
  colorTrace: optionTypes.colorTrace.default,
  renderMode: optionTypes.renderMode.default,
  overlayMix: optionTypes.overlayMix.default,
  bgColor: optionTypes.bgColor.default,
  palette: { ...optionTypes.palette.default, options: { levels: 256 } },
};

const MAX_RADIUS = 16;
const LUMA_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;
uniform sampler2D u_source;
void main() {
  vec3 color = texture(u_source, v_uv).rgb;
  fragColor = vec4(dot(color, vec3(0.2126, 0.7152, 0.0722)), 0.0, 0.0, 1.0);
}`;

const BLUR_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;
uniform sampler2D u_input;
uniform vec2 u_res;
uniform vec2 u_axis;
uniform int u_radius;
uniform float u_weights[${MAX_RADIUS * 2 + 1}];
void main() {
  vec2 pixel = v_uv * u_res;
  float total = 0.0;
  for (int offset = -${MAX_RADIUS}; offset <= ${MAX_RADIUS}; offset++) {
    if (offset < -u_radius || offset > u_radius) continue;
    vec2 samplePixel = clamp(pixel + u_axis * float(offset), vec2(0.5), u_res - vec2(0.5));
    total += texture(u_input, samplePixel / u_res).r * u_weights[offset + ${MAX_RADIUS}];
  }
  fragColor = vec4(total, 0.0, 0.0, 1.0);
}`;

const INK_GLSL = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;
uniform vec2 u_res;
`;

/** Where the ink goes, before it is cleaned: r is the ink. */
const INK_FS = `${INK_GLSL}
uniform sampler2D u_source;
uniform sampler2D u_fine;
uniform sampler2D u_coarse;
uniform int u_mode;
uniform float u_threshold;
uniform float u_softness;
uniform float u_textureSuppression;

float lumAt(vec2 uv) { return dot(texture(u_source, clamp(uv, 0.0, 1.0)).rgb, vec3(0.2126, 0.7152, 0.0722)); }

float legacyInk(vec2 uv) {
  vec2 p = 1.0 / u_res;
  float center = lumAt(uv) * 255.0;
  if (u_mode == 2) {
    float laplacian = abs(lumAt(uv - vec2(p.x, 0.0)) * 255.0
      + lumAt(uv + vec2(p.x, 0.0)) * 255.0
      + lumAt(uv - vec2(0.0, p.y)) * 255.0
      + lumAt(uv + vec2(0.0, p.y)) * 255.0 - center * 4.0);
    return smoothstep(u_threshold, u_threshold + 8.0, laplacian);
  }
  float a=lumAt(uv+p*vec2(-1,-1))*255.0, b=lumAt(uv+p*vec2(0,-1))*255.0;
  float c=lumAt(uv+p*vec2(1,-1))*255.0, d=lumAt(uv+p*vec2(-1,0))*255.0;
  float f=lumAt(uv+p*vec2(1,0))*255.0, g=lumAt(uv+p*vec2(-1,1))*255.0;
  float h=lumAt(uv+p*vec2(0,1))*255.0, i=lumAt(uv+p*vec2(1,1))*255.0;
  float gx=(c+2.0*f+i)-(a+2.0*d+g), gy=(g+2.0*h+i)-(a+2.0*b+c);
  return smoothstep(u_threshold, u_threshold + 12.0, length(vec2(gx, gy)));
}

float xdogInk(vec2 uv) {
  float difference = texture(u_fine, uv).r - texture(u_coarse, uv).r;
  float epsilon = (70.0 - u_threshold) / 1024.0;
  float ink = difference >= epsilon ? 0.0 : clamp(-tanh(u_softness * (difference - epsilon)), 0.0, 1.0);
  float structural = smoothstep(0.006, 0.055, abs(difference));
  return ink * mix(1.0, structural, u_textureSuppression);
}

void main() { fragColor = vec4(u_mode == 0 ? xdogInk(v_uv) : legacyInk(v_uv), 0.0, 0.0, 1.0); }`;

/** Follows each line a few pixels both ways: lines join up, and specks have nothing to join. */
const JOIN_FS = `${INK_GLSL}
uniform sampler2D u_ink;
uniform sampler2D u_fine;
uniform float u_clean;
float tap(sampler2D channel, ivec2 p) {
  return texelFetch(channel, clamp(p, ivec2(0), ivec2(u_res) - 1), 0).r;
}
vec2 along(ivec2 p) {
  float x = tap(u_fine, p + ivec2(1, 0)) - tap(u_fine, p - ivec2(1, 0));
  float y = tap(u_fine, p + ivec2(0, 1)) - tap(u_fine, p - ivec2(0, 1));
  float size = length(vec2(x, y));
  return size > 0.004 ? vec2(-y, x) / size : vec2(0.0);
}
void main() {
  // Walk from the pixel center in local coordinates. A low bit of the
  // interpolated UV can pick the other side of a texel and change every
  // subsequent step. Keep the fractional offset when choosing a sample.
  ivec2 origin = ivec2(gl_FragCoord.xy);
  float here = tap(u_ink, origin);
  float total = here;
  vec2 tangent = along(origin);
  for (int side = -1; side <= 1; side += 2) {
    vec2 pos = vec2(0.5);
    vec2 last = tangent * float(side);
    for (int k = 0; k < 5; k++) {
      pos += last;
      ivec2 cell = origin + ivec2(floor(pos));
      total += tap(u_ink, cell);
      if (k == 4) break;
      vec2 next = along(cell);
      if (next == vec2(0.0)) continue;
      last = dot(next, last) < 0.0 ? -next : next;
    }
  }
  float joined = smoothstep(0.22, 0.62, total / 11.0);
  fragColor = vec4(mix(here, joined, u_clean), 0.0, 0.0, 1.0);
}`;

const RENDER_FS = `${INK_GLSL}
uniform sampler2D u_source;
uniform sampler2D u_ink;
uniform int u_radius;
uniform float u_reach;
uniform vec3 u_lineColor;
uniform vec3 u_bgColor;
uniform float u_colorTrace;
uniform int u_overlay;
uniform float u_overlayMix;

void main() {
  float ink = 0.0;
  vec2 texel = 1.0 / u_res;
  for (int y = -u_radius; y <= u_radius; y++) {
    for (int x = -u_radius; x <= u_radius; x++) {
      if (length(vec2(float(x), float(y))) > u_reach) continue;
      ink = max(ink, texture(u_ink, v_uv + texel * vec2(float(x), float(y))).r);
    }
  }
  vec4 source = texture(u_source, v_uv);
  // A traced line has the color it runs through, much darker and purer.
  float value = dot(source.rgb, vec3(0.2126, 0.7152, 0.0722));
  vec3 traced = clamp(mix(vec3(value), source.rgb, 1.6), 0.0, 1.0) * 0.34;
  vec3 line = mix(u_lineColor, traced, u_colorTrace);
  vec3 base = u_overlay == 1 ? source.rgb : u_bgColor;
  float opacity = ink * (u_overlay == 1 ? u_overlayMix : 1.0);
  fragColor = vec4(mix(base, line, opacity), u_overlay == 1 ? source.a : 1.0);
}`;

type Cache = { luma: Program; blur: Program; ink: Program; join: Program; render: Program };
let cache: Cache | null = null;
const getCache = (gl: WebGL2RenderingContext): Cache => {
  if (cache) return cache;
  cache = {
    luma: linkProgram(gl, LUMA_FS, ["u_source"] as const),
    blur: linkProgram(gl, BLUR_FS, [
      "u_input",
      "u_res",
      "u_axis",
      "u_radius",
      "u_weights",
    ] as const),
    ink: linkProgram(gl, INK_FS, [
      "u_source",
      "u_fine",
      "u_coarse",
      "u_res",
      "u_mode",
      "u_threshold",
      "u_softness",
      "u_textureSuppression",
    ] as const),
    join: linkProgram(gl, JOIN_FS, ["u_ink", "u_fine", "u_res", "u_clean"] as const),
    render: linkProgram(gl, RENDER_FS, [
      "u_source",
      "u_ink",
      "u_res",
      "u_radius",
      "u_reach",
      "u_lineColor",
      "u_bgColor",
      "u_colorTrace",
      "u_overlay",
      "u_overlayMix",
    ] as const),
  };
  return cache;
};

const kernel = (sigma: number): { radius: number; weights: Float32Array } => {
  const safeSigma = Math.max(0.2, sigma);
  const radius = Math.min(MAX_RADIUS, Math.max(1, Math.ceil(safeSigma * 3)));
  const weights = new Float32Array(MAX_RADIUS * 2 + 1);
  let total = 0;
  for (let offset = -radius; offset <= radius; offset += 1) {
    const weight = Math.exp(-(offset * offset) / (2 * safeSigma * safeSigma));
    weights[offset + MAX_RADIUS] = weight;
    total += weight;
  }
  for (let offset = -radius; offset <= radius; offset += 1) weights[offset + MAX_RADIUS] /= total;
  return { radius, weights };
};

const runBlur = (
  gl: WebGL2RenderingContext,
  program: Program,
  vao: WebGLVertexArrayObject,
  input: TexEntry,
  horizontal: TexEntry,
  output: TexEntry,
  W: number,
  H: number,
  sigma: number,
) => {
  const { radius, weights } = kernel(sigma);
  const pass = (source: TexEntry, target: TexEntry, x: number, y: number) => {
    drawPass(
      gl,
      target,
      W,
      H,
      program,
      () => {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, source.tex);
        gl.uniform1i(program.uniforms.u_input, 0);
        gl.uniform2f(program.uniforms.u_res, W, H);
        gl.uniform2f(program.uniforms.u_axis, x, y);
        gl.uniform1i(program.uniforms.u_radius, radius);
        gl.uniform1fv(program.uniforms.u_weights, weights);
      },
      vao,
    );
  };
  pass(input, horizontal, 1, 0);
  pass(horizontal, output, 0, 1);
};

const edgeMode: Record<string, number> = { XDOG: 0, SOBEL: 1, LAPLACIAN: 2 };

const renderGL = (input: HTMLCanvasElement | OffscreenCanvas, options: typeof defaults) => {
  const context = getGLCtx();
  if (!context) return null;
  const { gl, canvas } = context;
  const programs = getCache(gl),
    vao = getQuadVAO(gl);
  const W = input.width,
    H = input.height;
  resizeGLCanvas(canvas, W, H);
  const source = ensureTexture(gl, "animeInk:source", W, H);
  // The two blurs differ by about 1/255 at a line, which 8 bits cannot hold.
  const lumaTexture = (name: string) =>
    ensureFloatTexture(gl, name, W, H) ?? ensureTexture(gl, name, W, H);
  const luma = lumaTexture("animeInk:luma");
  const fineH = lumaTexture("animeInk:fineH");
  const fine = lumaTexture("animeInk:fine");
  const coarseH = lumaTexture("animeInk:coarseH");
  const coarse = lumaTexture("animeInk:coarse");
  uploadSourceTexture(gl, source, input);
  drawPass(
    gl,
    luma,
    W,
    H,
    programs.luma,
    () => {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, source.tex);
      gl.uniform1i(programs.luma.uniforms.u_source, 0);
    },
    vao,
  );
  runBlur(gl, programs.blur, vao, luma, fineH, fine, W, H, options.sigma);
  runBlur(gl, programs.blur, vao, luma, coarseH, coarse, W, H, options.sigma * options.scaleRatio);
  const ink = ensureTexture(gl, "animeInk:ink", W, H);
  const joined = ensureTexture(gl, "animeInk:joined", W, H);
  const bind = (location: WebGLUniformLocation | null, unit: number, texture: TexEntry) => {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture.tex);
    gl.uniform1i(location, unit);
  };
  const inkUniforms = programs.ink.uniforms;
  drawPass(
    gl,
    ink,
    W,
    H,
    programs.ink,
    () => {
      bind(inkUniforms.u_source, 0, source);
      bind(inkUniforms.u_fine, 1, fine);
      bind(inkUniforms.u_coarse, 2, coarse);
      gl.uniform2f(inkUniforms.u_res, W, H);
      gl.uniform1i(inkUniforms.u_mode, edgeMode[String(options.source)] ?? 0);
      gl.uniform1f(inkUniforms.u_threshold, options.threshold);
      gl.uniform1f(inkUniforms.u_softness, options.lineSoftness);
      gl.uniform1f(inkUniforms.u_textureSuppression, options.textureSuppression);
    },
    vao,
  );
  const joinUniforms = programs.join.uniforms;
  drawPass(
    gl,
    joined,
    W,
    H,
    programs.join,
    () => {
      bind(joinUniforms.u_ink, 0, ink);
      bind(joinUniforms.u_fine, 1, fine);
      gl.uniform2f(joinUniforms.u_res, W, H);
      gl.uniform1f(joinUniforms.u_clean, options.textureSuppression);
    },
    vao,
  );
  const radius = Math.min(4, Math.max(0, Math.ceil(options.lineWidth - 1)));
  const uniforms = programs.render.uniforms;
  drawPass(
    gl,
    null,
    W,
    H,
    programs.render,
    () => {
      bind(uniforms.u_source, 0, source);
      bind(uniforms.u_ink, 1, joined);
      gl.uniform2f(uniforms.u_res, W, H);
      gl.uniform1i(uniforms.u_radius, radius);
      gl.uniform1f(uniforms.u_reach, Math.max(0.35, options.lineWidth - 0.65));
      const [r, g, b] = options.lineColor;
      gl.uniform3f(uniforms.u_lineColor, r! / 255, g! / 255, b! / 255);
      const [paperR, paperG, paperB] = options.bgColor;
      gl.uniform3f(uniforms.u_bgColor, paperR! / 255, paperG! / 255, paperB! / 255);
      gl.uniform1f(uniforms.u_colorTrace, options.colorTrace);
      gl.uniform1i(uniforms.u_overlay, options.renderMode === RENDER_MODE.OVERLAY ? 1 : 0);
      gl.uniform1f(uniforms.u_overlayMix, options.overlayMix);
    },
    vao,
  );
  return readoutToCanvas(canvas, W, H);
};

const animeInkLines = (input: any, options: Record<string, any> = defaults) => {
  const resolved: typeof defaults & Record<string, any> = { ...defaults, ...options };
  const W = input.width,
    H = input.height;
  if (glAvailable() && (options as { _webglAcceleration?: boolean })._webglAcceleration !== false) {
    const rendered = renderGL(input, resolved);
    if (rendered) {
      const identity = paletteIsIdentity(resolved.palette);
      const out = identity ? rendered : applyPalettePassToCanvas(rendered, W, H, resolved.palette);
      if (out) {
        logFilterBackend(
          "Anime Ink Lines",
          "WebGL2",
          `${resolved.source}${identity ? "" : "+palettePass"}`,
        );
        return out;
      }
    }
  }

  logFilterWasmStatus("Anime Ink Lines", false, "legacy CPU line fallback");
  const output = cloneCanvas(input, false);
  const outputContext = output.getContext("2d");
  const source = sourcePixels(input, output);
  if (!source || !outputContext) return input;
  const luminance = computeLuminance(source, W, H);
  const magnitude =
    String(resolved.source) === EDGE_SOURCE.LAPLACIAN
      ? laplacianEdges(luminance, W, H)
      : sobelEdges(luminance, W, H).magnitude;
  const edges = dilate(thresholdMap(magnitude, resolved.threshold), W, H, resolved.lineWidth);
  const pixels = new Uint8ClampedArray(source.length);
  const overlay = resolved.renderMode === RENDER_MODE.OVERLAY;
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const index = getBufferIndex(x, y, W),
        edge = edges[y * W + x] === 1;
      const base = overlay
        ? [source[index]!, source[index + 1]!, source[index + 2]!]
        : resolved.bgColor;
      const amount = edge ? (overlay ? clamp(0, 1, resolved.overlayMix) : 1) : 0;
      const color = srgbPaletteGetColor(
        resolved.palette,
        rgba(
          Math.round(base[0]! + (resolved.lineColor[0]! - base[0]!) * amount),
          Math.round(base[1]! + (resolved.lineColor[1]! - base[1]!) * amount),
          Math.round(base[2]! + (resolved.lineColor[2]! - base[2]!) * amount),
          255,
        ),
        resolved.palette.options,
      );
      fillBufferPixel(
        pixels,
        index,
        color[0],
        color[1],
        color[2],
        overlay ? source[index + 3] : 255,
      );
    }
  }
  outputContext.putImageData(new ImageData(pixels, W, H), 0, 0);
  return output;
};

export default defineFilter({
  name: "Anime Ink Lines",
  func: animeInkLines,
  optionTypes,
  options: defaults,
  defaults,
  description:
    "Clean ink lines, joined along the edges, that can take the color of what they surround",
});
