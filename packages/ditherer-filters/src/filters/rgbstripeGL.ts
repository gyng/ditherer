import { PALETTE_NEAREST_GLSL } from "../palettes/backend";
// WebGL2 renderer for the rgbStripe (CRT emulation) filter.
//
// Why: the CPU pipeline runs ~480ms at 1280x720 because the per-pixel work
// is heavy (Newton barrel inversion, 3-channel misconvergence sample, full
// brightness/contrast/gamma chain, palette quantize, separable bloom).
// Every per-pixel operation maps cleanly to a fragment shader, and the GPU
// chews through 1M pixels in <1ms per pass. With ~5 passes we expect total
// render time in the 10-15ms range including upload and readback.
//
// Rendering strategy: ping-pong between two RGBA8 textures bound to FBOs,
// then drawImage the GL canvas onto the returned 2D canvas. We always
// upload with UNPACK_FLIP_Y_WEBGL so input texture orientation matches the
// source canvas; the final drawImage handles the framebuffer flip.
//
// Bit-parity with the JS path is NOT a goal — float vs double precision and
// shader transcendentals will drift by ±1-2 per channel. Visual parity is.

import { watchGL, unavailable } from "../gl/lifetime";
import nearestPalette from "../palettes/nearest";

type RenderOpts = {
  width: number;
  height: number;
  // mask + size
  mask: Float32Array; // flat row-major RGB, length = maskW * maskH * 3
  maskW: number;
  maskH: number;
  maskCompensation: [number, number, number];
  // main loop
  brightness: number;
  contrast: number;
  exposure: number;
  gamma: number;
  phosphorScale: number;
  visibleScanlines: number;
  scanlineGap: number;
  scanlineStrength: number;
  beamMinWidth: number;
  beamMaxWidth: number;
  cornerFocus: number;
  includeScanline: boolean;
  misconvergence: number;
  curvature: number;
  overscan: number;
  vignette: number;
  damperWires: number;
  damperWireStrength: number;
  interlace: boolean;
  interlaceField: number;
  flicker: number;
  frameIndex: number;
  isDegaussing: boolean;
  degaussAge: number;
  degaussT: number;
  degaussWobbleX: number;
  degaussWobbleY: number;
  // post passes
  beamSpread: number;
  bloom: boolean;
  bloomThreshold: number;
  bloomRadius: number;
  bloomStrength: number;
  persistence: number;
  // palette: only nearest is supported here; non-nearest forces JS fallback.
  paletteLevels: number;
  // optional prev-frame data for interlace + persistence (length must match)
  prevOutput: Uint8ClampedArray | null;
};

type RgbStripeCanvas = HTMLCanvasElement | OffscreenCanvas;

let _gl: WebGL2RenderingContext | null = null;
let _glCanvas: RgbStripeCanvas | null = null;
let _supportChecked = false;
let _supported = false;

const createCanvas = (width = 1, height = 1): RgbStripeCanvas | null => {
  if (typeof document !== "undefined") {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    return canvas;
  }
  if (typeof OffscreenCanvas !== "undefined") {
    return new OffscreenCanvas(width, height);
  }
  return null;
};

const getCtx = (): WebGL2RenderingContext | null => {
  if (_gl) return unavailable(_gl) ? null : _gl;
  if (_supportChecked && !_supported) return null;
  _supportChecked = true;
  const c = createCanvas();
  if (!c) return null;
  // Premultiplied-alpha off so we can pass straight 0-255 byte data round trip.
  const gl = c.getContext("webgl2", {
    premultipliedAlpha: false,
    preserveDrawingBuffer: true,
    antialias: false,
    depth: false,
    stencil: false,
  }) as WebGL2RenderingContext | null;
  if (!gl) return null;
  _supported = true;
  _gl = gl;
  _glCanvas = c;
  watchGL(
    c,
    gl,
    () => {
      _cache = null;
      for (const name in _texPool) delete _texPool[name];
    },
    false,
  );
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  return gl;
};

// Detection-only wrapper used by callers that want to choose between paths
// before spending time setting up render data.
export const rgbStripeGLAvailable = (): boolean => getCtx() !== null;

// ── shader plumbing ────────────────────────────────────────────────────────

// Standard no-flip vertex shader. v_uv is in framebuffer space:
// (0,0) bottom-left, (1,1) top-right. With UNPACK_FLIP_Y_WEBGL=true on
// input upload, texture row 0 = source row 0 (top). drawImage from the GL
// canvas to the 2D canvas flips the framebuffer, so 2D-canvas row N ends
// up at framebuffer y=H-1-N. Main shader converts px.y → JS-y explicitly.
const VS = `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

// Main pass: curvature + degauss warp + misconvergence + degauss hue + mask
// + brightness/contrast/gamma + scanline + flicker + vignette + nearest
// palette quantize. Matches the JS reference math at f32 precision.
const FS_MAIN = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_input;
uniform sampler2D u_mask;
uniform vec2 u_res;
uniform vec2 u_maskSize;     // (maskW, maskH)
uniform vec3 u_maskCompensation;

uniform float u_brightness;  // 0-255 add
uniform float u_contrast;
uniform float u_exposure;
uniform float u_gamma;       // tube voltage-to-light exponent

uniform float u_phosphorScale;
uniform float u_visibleScanlines;
uniform float u_scanlineStrength;
uniform int   u_includeScanline;
uniform float u_beamMinWidth;
uniform float u_beamMaxWidth;
uniform float u_cornerFocus;

uniform float u_misconvergence;
uniform float u_curvature;
uniform float u_overscan;
uniform float u_vignette;
uniform int   u_damperWires;
uniform float u_damperWireStrength;

uniform float u_flicker;
uniform float u_flickerAmount;

uniform int   u_isDegaussing;
uniform float u_degaussAge;
uniform float u_degaussT;
uniform float u_degaussWobbleX;
uniform float u_degaussWobbleY;
uniform float u_degaussMiscBoost;  // misconvergence + degauss extra

float invertRadius(float rDst, float k) {
  if (rDst == 0.0) return 0.0;
  float r = rDst;
  for (int i = 0; i < 8; i++) {
    float r2 = r * r;
    float f = r * (1.0 + k * r2) - rDst;
    float fp = 1.0 + 3.0 * k * r2;
    if (fp != 0.0) r -= f / fp;
  }
  return r;
}

// Takes a JS-oriented pixel position (y=0 at top). UNPACK_FLIP_Y_WEBGL=true
// stores the texture upside-down relative to the source (row 0 = source
// bottom), so we flip y when sampling.
vec4 readClamped(sampler2D s, vec2 px) {
  vec2 cp = clamp(px, vec2(0.0), u_res - vec2(1.0));
  return texture(s, vec2(cp.x + 0.5, u_res.y - 0.5 - cp.y) / u_res);
}

// The share of a Gaussian spot that lands on a pixel. Its whole light stays the same
// however wide it is, as the beam carries the same current.
float normalArea(float z) {
  return 1.0 / (1.0 + exp(-1.5976 * z - 0.070565992 * z * z * z));
}
float beamShare(float away, float height, float sigma) {
  float width = max(0.01, sigma);
  return (normalArea((away + 0.5 * height) / width) - normalArea((away - 0.5 * height) / width)) / height;
}

vec3 toLight(vec3 signal) {
  float contrastGain = exp2(u_contrast / 20.0);
  vec3 voltage = clamp((signal - vec3(0.5)) * contrastGain + vec3(0.5 + u_brightness / 255.0), 0.0, 1.0);
  return pow(voltage, vec3(max(0.01, u_gamma))) * max(0.0, u_exposure);
}

void main() {
  // Framebuffer-space pixel coord (y=0 at bottom).
  vec2 px_fb = floor(v_uv * u_res);
  float x = px_fb.x;
  // JS-space y (0 at top) — matches the reference loop's y. drawImage flips
  // the framebuffer on copy to the 2D canvas so fb-bottom ends up at
  // 2D-canvas bottom; rewriting y here makes the shader's per-pixel math
  // identical to the JS path without rewiring sampling helpers.
  float y = u_res.y - 1.0 - px_fb.y;

  // Curvature.
  float srcX = x;
  float srcY = y;
  // Where the beam lands, before rounding. The raster bends with the picture.
  float rasterY = y;
  float cx = u_res.x * 0.5;
  float cy = u_res.y * 0.5;
  float rNorm = sqrt(cx * cx + cy * cy);
  if (u_curvature > 0.0) {
    float nx = (x - cx) / rNorm;
    float ny = (y - cy) / rNorm;
    float rDst = sqrt(nx * nx + ny * ny);
    float k = u_curvature * 2.0;
    float rSrc = invertRadius(rDst, k);
    float s = rDst > 0.0 ? rSrc / rDst : 1.0;
    srcX = floor(cx + nx * s * rNorm + 0.5);
    rasterY = cy + ny * s * rNorm;
    srcY = floor(rasterY + 0.5);
  }
  if (u_overscan > 0.0) {
    float zoom = 1.0 / max(0.5, 1.0 - u_overscan);
    srcX = cx + (srcX - cx) * zoom;
    srcY = cy + (srcY - cy) * zoom;
  }

  // Degauss raster warp.
  if (u_isDegaussing == 1) {
    float warpFreqX = 3.5 + u_degaussAge * 0.15;
    float warpFreqY = 2.8 + u_degaussAge * 0.12;
    float warpAmp = u_degaussT * u_degaussT * 40.0;
    srcX += floor(sin(y / u_res.y * 3.1415926535 * warpFreqY + u_degaussAge * 1.9) * warpAmp + 0.5);
    float warpY = floor(sin(x / u_res.x * 3.1415926535 * warpFreqX + u_degaussAge * 2.7) * warpAmp * 0.5 + 0.5);
    srcY += warpY;
    rasterY += warpY;
  }

  // Out of bounds → black.
  if (srcX < 0.0 || srcX >= u_res.x || srcY < 0.0 || srcY >= u_res.y) {
    fragColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }

  // Misconvergence + degauss wobble: 3 channel taps with per-channel offsets.
  float effMisc = u_misconvergence + u_degaussMiscBoost;
  vec2 rOff = vec2(0.0), gOff = vec2(0.0), bOff = vec2(0.0);
  if (effMisc > 0.0) {
    float halfW = u_res.x * 0.5;
    float halfH = u_res.y * 0.5;
    float ddx = (x - halfW) / halfW;
    float ddy = (y - halfH) / halfH;
    float dist = sqrt(ddx * ddx + ddy * ddy);
    float offset = floor(effMisc * dist + 0.5);
    rOff = vec2(floor(ddx * offset + u_degaussWobbleX + 0.5), floor(ddy * offset * 0.3 + u_degaussWobbleY + 0.5));
    bOff = vec2(floor(-ddx * offset - u_degaussWobbleX * 0.7 + 0.5), floor(-ddy * offset * 0.3 - u_degaussWobbleY * 0.7 + 0.5));
    gOff = vec2(floor(u_degaussWobbleX * 0.3 + 0.5), floor(u_degaussWobbleY * 0.5 + 0.5));
  }
  float srcA = readClamped(u_input, vec2(srcX, srcY)).a;
  mat3 hue = mat3(1.0);
  // Degauss hue rotation.
  if (u_isDegaussing == 1) {
    float ddx = (x - cx) / cx;
    float ddy = (y - cy) / cy;
    float hueAngle = u_degaussT * u_degaussT * 3.1415926535 * 1.5
      * sin(ddx * 2.5 + u_degaussAge * 1.3)
      * cos(ddy * 2.0 + u_degaussAge * 0.9);
    float c = cos(hueAngle);
    float sn = sin(hueAngle);
    hue = mat3(
      0.213 + 0.787 * c - 0.213 * sn, 0.213 - 0.213 * c + 0.143 * sn, 0.213 - 0.213 * c - 0.787 * sn,
      0.715 - 0.715 * c - 0.715 * sn, 0.715 + 0.285 * c + 0.140 * sn, 0.715 - 0.715 * c + 0.715 * sn,
      0.072 - 0.072 * c + 0.928 * sn, 0.072 - 0.072 * c - 0.283 * sn, 0.072 + 0.928 * c + 0.072 * sn);
  }

  vec3 v = vec3(0.0);
  float radial = clamp(length(vec2((x - cx) / max(cx, 1.0), (y - cy) / max(cy, 1.0))), 0.0, 1.5);
  if (u_includeScanline == 1) {
    // Each scanline carries one row of the signal, which the beam writes as a soft spot. More
    // current and the corners of the screen widen the spot, until it reaches its neighbors.
    float pitch = u_visibleScanlines / u_res.y;
    float position = (rasterY + 0.5) * pitch;
    float zoom = 1.0 / max(0.5, 1.0 - u_overscan);
    for (int k = -2; k <= 2; k++) {
      float line = floor(position) + float(k);
      if (line < 0.0 || line >= u_visibleScanlines) continue;
      vec3 signal = vec3(0.0);
      for (int j = -1; j <= 1; j++) {
        float at = (line + 0.5 + float(j) / 3.0) / pitch - 0.5;
        float row = floor(cy + (at - cy) * zoom + 0.4983);
        signal += vec3(
          readClamped(u_input, vec2(srcX, row) + rOff).r,
          readClamped(u_input, vec2(srcX, row) + gOff).g,
          readClamped(u_input, vec2(srcX, row) + bOff).b);
      }
      vec3 light = toLight(clamp(hue * (signal / 3.0), 0.0, 1.0));
      float current = sqrt(clamp(dot(light, vec3(0.2126, 0.7152, 0.0722)), 0.0, 1.0));
      float sigma = mix(u_beamMinWidth, max(u_beamMinWidth, u_beamMaxWidth), current)
        + u_cornerFocus * radial * radial;
      float away = position - line - 0.5;
      float even = max(0.0, 1.0 - abs(away));
      v += light * mix(even, beamShare(away, pitch, sigma), clamp(u_scanlineStrength, 0.0, 1.0));
    }
  } else {
    vec2 at = vec2(srcX, srcY);
    vec3 signal = vec3(readClamped(u_input, at + rOff).r, readClamped(u_input, at + gOff).g, readClamped(u_input, at + bOff).b);
    v = toLight(clamp(hue * signal, 0.0, 1.0));
  }

  // Mask multiply (mask cell selected by floor(px / phosphorScale) mod size),
  // compensated by per-channel mean transmission so neutral fields stay neutral.
  vec2 maskCoord = mod(floor(vec2(x, y) / u_phosphorScale), u_maskSize);
  vec3 m = texture(u_mask, (maskCoord + 0.5) / u_maskSize).rgb;
  v *= m * u_maskCompensation;

  // Trinitron-style aperture grilles require one or two horizontal tungsten
  // stabilizing wires, depending on tube size.
  if (u_damperWires > 0 && u_damperWireStrength > 0.0) {
    float normalizedY = (y + 0.5) / u_res.y;
    float wireDistance = abs(normalizedY - 0.5);
    if (u_damperWires >= 2) wireDistance = min(abs(normalizedY - 1.0 / 3.0), abs(normalizedY - 2.0 / 3.0));
    float wire = 1.0 - smoothstep(0.35 / u_res.y, 1.35 / u_res.y, wireDistance);
    v *= 1.0 - wire * u_damperWireStrength;
  }

  // Degauss flash.
  if (u_isDegaussing == 1) {
    float flash = 1.0 + u_degaussT * 1.2 * abs(sin(u_degaussAge * 0.8));
    v *= flash;
  }

  // Flicker.
  if (u_flicker > 0.0) v *= u_flickerAmount;

  // Vignette.
  if (u_vignette > 0.0) {
    float ddx = x - cx;
    float ddy = y - cy;
    float dist = sqrt(ddx * ddx + ddy * ddy) / rNorm;
    float vFactor = max(0.0, 1.0 - u_vignette * dist * dist);
    v *= vFactor;
  }

  fragColor = vec4(max(v, vec3(0.0)), srcA);
}
`;

// Beam spread: horizontal weighted blur (triangular weights).
const FS_BEAM = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_input;
uniform vec2 u_res;
uniform int u_radius;

void main() {
  vec3 acc = vec3(0.0);
  float wsum = 0.0;
  float invStep = 1.0 / u_res.x;
  float r = float(u_radius);
  float rPlus1 = r + 1.0;
  for (int kx = -16; kx <= 16; kx++) {
    if (kx < -u_radius || kx > u_radius) continue;
    float fkx = float(kx);
    float w = 1.0 - abs(fkx) / rPlus1;
    vec2 uv = clamp(v_uv + vec2(fkx * invStep, 0.0),
                    vec2(0.5 / u_res.x, 0.5 / u_res.y),
                    vec2(1.0 - 0.5 / u_res.x, 1.0 - 0.5 / u_res.y));
    acc += texture(u_input, uv).rgb * w;
    wsum += w;
  }
  vec4 center = texture(u_input, v_uv);
  fragColor = vec4(acc / wsum, center.a);
}
`;

// Bloom step 1: bright-pass extract (subtract threshold, clamp to 0).
const FS_BRIGHT = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;
uniform sampler2D u_input;
uniform float u_threshold;

void main() {
  vec4 c = texture(u_input, v_uv);
  vec3 bright = max(c.rgb * 255.0 - vec3(u_threshold), vec3(0.0));
  fragColor = vec4(bright / 255.0, c.a);
}
`;

// Bloom step 2/3: separable box blur (horizontal then vertical).
const FS_BLUR = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;
uniform sampler2D u_input;
uniform vec2 u_res;
uniform vec2 u_dir;     // (1/W, 0) for H, (0, 1/H) for V
uniform int u_radius;

void main() {
  vec3 acc = vec3(0.0);
  float n = 0.0;
  for (int k = -32; k <= 32; k++) {
    if (k < -u_radius || k > u_radius) continue;
    vec2 uv = clamp(v_uv + u_dir * float(k),
                    vec2(0.5 / u_res.x, 0.5 / u_res.y),
                    vec2(1.0 - 0.5 / u_res.x, 1.0 - 0.5 / u_res.y));
    acc += texture(u_input, uv).rgb;
    n += 1.0;
  }
  fragColor = vec4(acc / n, 1.0);
}
`;

// Bloom composite: main + bloom*strength.
const FS_BLOOM_COMP = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;
uniform sampler2D u_main;
uniform sampler2D u_bloom;
uniform float u_strength;

void main() {
  vec4 m = texture(u_main, v_uv);
  vec3 b = texture(u_bloom, v_uv).rgb;
  fragColor = vec4(min(vec3(1.0), m.rgb + b * u_strength), m.a);
}
`;

// Interlace after the spatial display passes. This prevents the retained field
// from receiving beam spread and bloom a second time on every subsequent frame.
const FS_INTERLACE = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;
uniform sampler2D u_current;
uniform sampler2D u_prev;
uniform vec2 u_res;
uniform float u_visibleScanlines;
uniform int u_field;
uniform float u_curvature;

vec3 srgbToLinear(vec3 encoded) {
  vec3 low = encoded / 12.92;
  vec3 high = pow((encoded + 0.055) / 1.055, vec3(2.4));
  return mix(low, high, step(vec3(0.04045), encoded));
}

void main() {
  float y = u_res.y - 1.0 - floor(v_uv.y * u_res.y);
  vec2 middle = u_res * 0.5;
  vec2 n = (vec2(floor(v_uv.x * u_res.x), y) - middle) / length(middle);
  float target = length(n), radius = target, k = u_curvature * 2.0;
  for (int i = 0; i < 8; i++) {
    radius -= (radius * (1.0 + k * radius * radius) - target) / (1.0 + 3.0 * k * radius * radius);
  }
  if (target > 0.0) y = middle.y + n.y * (radius / target) * length(middle);
  float rasterLine = floor((y + 0.5) * u_visibleScanlines / u_res.y);
  vec4 current = texture(u_current, v_uv);
  if (int(mod(rasterLine, 2.0)) == u_field) {
    fragColor = current;
  } else {
    vec4 previous = texture(u_prev, v_uv);
    fragColor = vec4(srgbToLinear(previous.rgb), previous.a);
  }
}
`;

// Persistence blend.
const FS_PERSIST = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;
uniform sampler2D u_main;
uniform sampler2D u_prev;
uniform float u_keep;

vec3 srgbToLinear(vec3 encoded) {
  vec3 low = encoded / 12.92;
  vec3 high = pow((encoded + 0.055) / 1.055, vec3(2.4));
  return mix(low, high, step(vec3(0.04045), encoded));
}

void main() {
  vec4 m = texture(u_main, v_uv);
  vec4 p = texture(u_prev, v_uv);
  fragColor = vec4(max(m.rgb, srgbToLinear(p.rgb) * u_keep), m.a);
}
`;

// Final display encoding: physical passes work in linear emitted light. Encode
// once for the browser target and quantize only after encoding.
const FS_OUTPUT = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;
uniform sampler2D u_input;
uniform int u_paletteLevels;
${PALETTE_NEAREST_GLSL}

vec3 linearToSrgb(vec3 linear) {
  vec3 low = linear * 12.92;
  vec3 high = 1.055 * pow(max(linear, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055;
  return mix(low, high, step(vec3(0.0031308), linear));
}

void main() {
  vec4 source = texture(u_input, v_uv);
  vec3 encoded = clamp(linearToSrgb(source.rgb), 0.0, 1.0);
  if (u_paletteLevels < 256) encoded = nearestRGB(encoded, float(u_paletteLevels));
  fragColor = vec4(encoded, source.a);
}
`;

type Program = {
  prog: WebGLProgram;
  uniforms: Record<string, WebGLUniformLocation | null>;
};

const compileShader = (gl: WebGL2RenderingContext, type: number, src: string): WebGLShader => {
  const sh = gl.createShader(type);
  if (!sh) throw new Error("createShader failed");
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh) || "(no log)";
    gl.deleteShader(sh);
    throw new Error(`shader compile failed: ${log}\n--- src ---\n${src}`);
  }
  return sh;
};

const linkProgram = (
  gl: WebGL2RenderingContext,
  fsSrc: string,
  uniformNames: string[],
): Program => {
  const vs = compileShader(gl, gl.VERTEX_SHADER, VS);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
  const prog = gl.createProgram();
  if (!prog) throw new Error("createProgram failed");
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.bindAttribLocation(prog, 0, "a_pos");
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(prog) || "(no log)";
    throw new Error(`program link failed: ${log}`);
  }
  const uniforms: Record<string, WebGLUniformLocation | null> = {};
  for (const n of uniformNames) uniforms[n] = gl.getUniformLocation(prog, n);
  return { prog, uniforms };
};

// Cached programs and quad VAO.
type Cache = {
  main: Program;
  beam: Program;
  bright: Program;
  blur: Program;
  bloomComp: Program;
  interlace: Program;
  persist: Program;
  output: Program;
  vao: WebGLVertexArrayObject;
};
let _cache: Cache | null = null;

const initCache = (gl: WebGL2RenderingContext): Cache => {
  if (_cache) return _cache;
  const mainUniforms = [
    "u_input",
    "u_mask",
    "u_res",
    "u_maskSize",
    "u_maskCompensation",
    "u_brightness",
    "u_contrast",
    "u_exposure",
    "u_gamma",
    "u_phosphorScale",
    "u_visibleScanlines",
    "u_scanlineStrength",
    "u_includeScanline",
    "u_beamMinWidth",
    "u_beamMaxWidth",
    "u_cornerFocus",
    "u_misconvergence",
    "u_curvature",
    "u_overscan",
    "u_vignette",
    "u_damperWires",
    "u_damperWireStrength",
    "u_flicker",
    "u_flickerAmount",
    "u_isDegaussing",
    "u_degaussAge",
    "u_degaussT",
    "u_degaussWobbleX",
    "u_degaussWobbleY",
    "u_degaussMiscBoost",
  ];
  const main = linkProgram(gl, FS_MAIN, mainUniforms);
  const beam = linkProgram(gl, FS_BEAM, ["u_input", "u_res", "u_radius"]);
  const bright = linkProgram(gl, FS_BRIGHT, ["u_input", "u_threshold"]);
  const blur = linkProgram(gl, FS_BLUR, ["u_input", "u_res", "u_dir", "u_radius"]);
  const bloomComp = linkProgram(gl, FS_BLOOM_COMP, ["u_main", "u_bloom", "u_strength"]);
  const interlace = linkProgram(gl, FS_INTERLACE, [
    "u_current",
    "u_prev",
    "u_res",
    "u_visibleScanlines",
    "u_field",
    "u_curvature",
  ]);
  const persist = linkProgram(gl, FS_PERSIST, ["u_main", "u_prev", "u_keep"]);
  const output = linkProgram(gl, FS_OUTPUT, ["u_input", "u_paletteLevels"]);

  // Full-screen quad in clip space.
  const vao = gl.createVertexArray();
  if (!vao) throw new Error("createVertexArray failed");
  gl.bindVertexArray(vao);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(null);

  _cache = { main, beam, bright, blur, bloomComp, interlace, persist, output, vao };
  return _cache;
};

// Texture pool: keep input + 4 ping-pong textures + mask + prev.
type TexEntry = { tex: WebGLTexture; fbo: WebGLFramebuffer; w: number; h: number };
const _texPool: Record<string, TexEntry> = {};

const ensureTexture = (
  gl: WebGL2RenderingContext,
  name: string,
  w: number,
  h: number,
  precise = false,
): TexEntry => {
  let e = _texPool[name];
  if (e && e.w === w && e.h === h) return e;
  if (e) {
    gl.deleteTexture(e.tex);
    gl.deleteFramebuffer(e.fbo);
  }
  const tex = gl.createTexture();
  const fbo = gl.createFramebuffer();
  if (!tex || !fbo) throw new Error("createTexture/Framebuffer failed");
  gl.bindTexture(gl.TEXTURE_2D, tex);
  // Linear light in 8 bits has too few steps for the shadows.
  if (precise && gl.getExtension("EXT_color_buffer_float")) {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
  } else {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  }
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  e = { tex, fbo, w, h };
  _texPool[name] = e;
  return e;
};

const drawTo = (
  gl: WebGL2RenderingContext,
  target: TexEntry | null, // null means default framebuffer (gl canvas)
  w: number,
  h: number,
  prog: Program,
  setUniforms: () => void,
  vao: WebGLVertexArrayObject,
) => {
  gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.fbo : null);
  gl.viewport(0, 0, w, h);
  gl.useProgram(prog.prog);
  setUniforms();
  gl.bindVertexArray(vao);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  gl.bindVertexArray(null);
};

// Render. Returns a fresh 2D canvas of the kind supported by the current
// execution scope. Caller is responsible for null-checking first.
export const renderRgbStripeGL = (
  source: HTMLCanvasElement | OffscreenCanvas,
  o: RenderOpts,
): RgbStripeCanvas | null => {
  const gl = getCtx();
  if (!gl || !_glCanvas) return null;
  const cache = initCache(gl);
  const W = o.width,
    H = o.height;

  // Resize the GL canvas (drives default framebuffer size).
  if (_glCanvas.width !== W) _glCanvas.width = W;
  if (_glCanvas.height !== H) _glCanvas.height = H;

  // Upload the input image to a texture. Recreate each call because the
  // source canvas content changes; using texImage2D from a canvas pulls the
  // current pixels.
  const inputEntry = ensureTexture(gl, "input", W, H);
  gl.bindTexture(gl.TEXTURE_2D, inputEntry.tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, source as TexImageSource);

  // Mask texture: small (≤6x4 typically) RGBA8 with alpha=255.
  const maskEntry = ensureTexture(gl, "mask", o.maskW, o.maskH);
  gl.bindTexture(gl.TEXTURE_2D, maskEntry.tex);
  // Convert RGB f32 to RGBA u8 for upload.
  const maskBytes = new Uint8Array(o.maskW * o.maskH * 4);
  for (let i = 0; i < o.maskW * o.maskH; i++) {
    maskBytes[i * 4] = Math.round(o.mask[i * 3] * 255);
    maskBytes[i * 4 + 1] = Math.round(o.mask[i * 3 + 1] * 255);
    maskBytes[i * 4 + 2] = Math.round(o.mask[i * 3 + 2] * 255);
    maskBytes[i * 4 + 3] = 255;
  }
  // Mask values can exceed 1.0 (e.g. STAGGERED uses 0.9, 0.8 so they're <=1).
  // Looking at masks: VERTICAL has 1, e where e=1-strength (0..1), STAGGERED
  // has 0.8, 0.9 max — all ≤1, safe to encode as u8.
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    gl.RGBA8,
    o.maskW,
    o.maskH,
    0,
    gl.RGBA,
    gl.UNSIGNED_BYTE,
    maskBytes,
  );
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);

  // Previous-frame texture (for interlace + persistence). Uploaded with
  // UNPACK_FLIP_Y_WEBGL=true so its orientation matches the input texture —
  // sampling at v_uv gives the same canvas pixel for both, and the shader's
  // JS-y readClamped helper handles both identically.
  const hasPrev = !!(o.prevOutput && o.prevOutput.length === W * H * 4);
  const prevEntry = ensureTexture(gl, "prev", W, H);
  if (hasPrev) {
    gl.bindTexture(gl.TEXTURE_2D, prevEntry.tex);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA8,
      W,
      H,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      o.prevOutput as Uint8ClampedArray,
    );
  }

  // Pass 1: main → texA.
  const texA = ensureTexture(gl, "A", W, H, true);
  drawTo(
    gl,
    texA,
    W,
    H,
    cache.main,
    () => {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, inputEntry.tex);
      gl.uniform1i(cache.main.uniforms.u_input, 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, maskEntry.tex);
      gl.uniform1i(cache.main.uniforms.u_mask, 1);
      gl.uniform2f(cache.main.uniforms.u_res, W, H);
      gl.uniform2f(cache.main.uniforms.u_maskSize, o.maskW, o.maskH);
      gl.uniform3f(cache.main.uniforms.u_maskCompensation, ...o.maskCompensation);
      gl.uniform1f(cache.main.uniforms.u_brightness, o.brightness);
      gl.uniform1f(cache.main.uniforms.u_contrast, o.contrast);
      gl.uniform1f(cache.main.uniforms.u_exposure, o.exposure);
      gl.uniform1f(cache.main.uniforms.u_gamma, o.gamma);
      gl.uniform1f(cache.main.uniforms.u_phosphorScale, o.phosphorScale);
      gl.uniform1f(cache.main.uniforms.u_visibleScanlines, o.visibleScanlines);
      gl.uniform1f(cache.main.uniforms.u_scanlineStrength, o.scanlineStrength);
      gl.uniform1i(cache.main.uniforms.u_includeScanline, o.includeScanline ? 1 : 0);
      gl.uniform1f(cache.main.uniforms.u_beamMinWidth, o.beamMinWidth);
      gl.uniform1f(cache.main.uniforms.u_beamMaxWidth, o.beamMaxWidth);
      gl.uniform1f(cache.main.uniforms.u_cornerFocus, o.cornerFocus);
      gl.uniform1f(cache.main.uniforms.u_misconvergence, o.misconvergence);
      gl.uniform1f(cache.main.uniforms.u_curvature, o.curvature);
      gl.uniform1f(cache.main.uniforms.u_overscan, o.overscan);
      gl.uniform1f(cache.main.uniforms.u_vignette, o.vignette);
      gl.uniform1i(cache.main.uniforms.u_damperWires, o.damperWires);
      gl.uniform1f(cache.main.uniforms.u_damperWireStrength, o.damperWireStrength);
      gl.uniform1f(cache.main.uniforms.u_flicker, o.flicker);
      gl.uniform1f(cache.main.uniforms.u_flickerAmount, computeFlickerAmount(o));
      gl.uniform1i(cache.main.uniforms.u_isDegaussing, o.isDegaussing ? 1 : 0);
      gl.uniform1f(cache.main.uniforms.u_degaussAge, o.degaussAge);
      gl.uniform1f(cache.main.uniforms.u_degaussT, o.degaussT);
      gl.uniform1f(cache.main.uniforms.u_degaussWobbleX, o.degaussWobbleX);
      gl.uniform1f(cache.main.uniforms.u_degaussWobbleY, o.degaussWobbleY);
      const miscBoost = o.isDegaussing ? o.degaussT * o.degaussT * 50 : 0;
      gl.uniform1f(cache.main.uniforms.u_degaussMiscBoost, miscBoost);
    },
    cache.vao,
  );

  // Pass 2: beam spread (optional) → texB. If skipped, just keep texA.
  let mainTex = texA;
  if (o.beamSpread > 0) {
    const texB = ensureTexture(gl, "B", W, H, true);
    drawTo(
      gl,
      texB,
      W,
      H,
      cache.beam,
      () => {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, mainTex.tex);
        gl.uniform1i(cache.beam.uniforms.u_input, 0);
        gl.uniform2f(cache.beam.uniforms.u_res, W, H);
        gl.uniform1i(cache.beam.uniforms.u_radius, Math.min(16, Math.round(o.beamSpread)));
      },
      cache.vao,
    );
    mainTex = texB;
  }

  // Pass 3-5: bloom (optional). Bright extract → blurH → blurV → composite.
  if (o.bloom) {
    const texBright = ensureTexture(gl, "bright", W, H, true);
    drawTo(
      gl,
      texBright,
      W,
      H,
      cache.bright,
      () => {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, mainTex.tex);
        gl.uniform1i(cache.bright.uniforms.u_input, 0);
        gl.uniform1f(cache.bright.uniforms.u_threshold, o.bloomThreshold);
      },
      cache.vao,
    );

    const texBlurH = ensureTexture(gl, "blurH", W, H, true);
    drawTo(
      gl,
      texBlurH,
      W,
      H,
      cache.blur,
      () => {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, texBright.tex);
        gl.uniform1i(cache.blur.uniforms.u_input, 0);
        gl.uniform2f(cache.blur.uniforms.u_res, W, H);
        gl.uniform2f(cache.blur.uniforms.u_dir, 1 / W, 0);
        gl.uniform1i(cache.blur.uniforms.u_radius, Math.min(32, o.bloomRadius));
      },
      cache.vao,
    );

    const texBlurV = ensureTexture(gl, "blurV", W, H, true);
    drawTo(
      gl,
      texBlurV,
      W,
      H,
      cache.blur,
      () => {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, texBlurH.tex);
        gl.uniform1i(cache.blur.uniforms.u_input, 0);
        gl.uniform2f(cache.blur.uniforms.u_res, W, H);
        gl.uniform2f(cache.blur.uniforms.u_dir, 0, 1 / H);
        gl.uniform1i(cache.blur.uniforms.u_radius, Math.min(32, o.bloomRadius));
      },
      cache.vao,
    );

    const texBloomed = ensureTexture(gl, "bloomed", W, H, true);
    drawTo(
      gl,
      texBloomed,
      W,
      H,
      cache.bloomComp,
      () => {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, mainTex.tex);
        gl.uniform1i(cache.bloomComp.uniforms.u_main, 0);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, texBlurV.tex);
        gl.uniform1i(cache.bloomComp.uniforms.u_bloom, 1);
        gl.uniform1f(cache.bloomComp.uniforms.u_strength, o.bloomStrength);
      },
      cache.vao,
    );
    mainTex = texBloomed;
  }

  // Interlace selects the current source-line field and carries the already
  // rendered opposite field from history. Static images remain fully woven.
  if (o.interlace && hasPrev) {
    const texInterlaced = ensureTexture(gl, "interlaced", W, H, true);
    drawTo(
      gl,
      texInterlaced,
      W,
      H,
      cache.interlace,
      () => {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, mainTex.tex);
        gl.uniform1i(cache.interlace.uniforms.u_current, 0);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, prevEntry.tex);
        gl.uniform1i(cache.interlace.uniforms.u_prev, 1);
        gl.uniform2f(cache.interlace.uniforms.u_res, W, H);
        gl.uniform1f(cache.interlace.uniforms.u_visibleScanlines, o.visibleScanlines);
        gl.uniform1i(cache.interlace.uniforms.u_field, o.interlaceField);
        gl.uniform1f(cache.interlace.uniforms.u_curvature, o.curvature);
      },
      cache.vao,
    );
    mainTex = texInterlaced;
  }

  // Pass N: persistence (optional), still in emitted-light space.
  if (o.persistence > 0 && hasPrev) {
    const texPersist = ensureTexture(gl, "persisted", W, H, true);
    drawTo(
      gl,
      texPersist,
      W,
      H,
      cache.persist,
      () => {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, mainTex.tex);
        gl.uniform1i(cache.persist.uniforms.u_main, 0);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, prevEntry.tex);
        gl.uniform1i(cache.persist.uniforms.u_prev, 1);
        gl.uniform1f(cache.persist.uniforms.u_keep, o.persistence);
      },
      cache.vao,
    );
    mainTex = texPersist;
  }

  // Encode linear emitted light for the browser and quantize only afterward.
  drawTo(
    gl,
    null,
    W,
    H,
    cache.output,
    () => {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, mainTex.tex);
      gl.uniform1i(cache.output.uniforms.u_input, 0);
      gl.uniform1i(cache.output.uniforms.u_paletteLevels, o.paletteLevels);
    },
    cache.vao,
  );

  // Build the output 2D canvas via drawImage — the browser handles the
  // framebuffer flip so the result is correctly oriented relative to the
  // input source canvas.
  const outCanvas = createCanvas(W, H);
  if (!outCanvas) return null;
  const ctx = outCanvas.getContext("2d") as
    | CanvasRenderingContext2D
    | OffscreenCanvasRenderingContext2D
    | null;
  if (!ctx) return null;
  ctx.drawImage(_glCanvas, 0, 0);
  return outCanvas;
};

// Mirror the JS computation of flickerAmount so the shader doesn't need to
// recompute it (it's a per-frame scalar, not per-pixel).
const computeFlickerAmount = (o: RenderOpts): number => {
  if (o.flicker <= 0) return 1;
  const fi = o.frameIndex;
  return 1 - o.flicker + o.flicker * (Math.sin(fi * 7.3 + Math.cos(fi * 3.1)) * 0.5 + 0.5);
};

// Identify whether the supplied palette is the default `nearest` palette
// (the only one supported by the shader path). For anything else, the
// caller should fall back to the JS pipeline.
export const paletteShaderLevels = (
  palette: { name?: string; options?: { levels?: number; colors?: number[][] } } | undefined,
): number | null => {
  if (!palette) return 256;
  if (palette.name !== nearestPalette.name) return null;
  if (palette.options?.colors) return null;
  const lv = palette.options?.levels ?? 256;
  if (lv < 1 || lv > 256) return null;
  return lv;
};
