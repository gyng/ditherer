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

const FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;
uniform sampler2D u_source;
uniform vec2 u_res;
uniform int u_mode;
uniform float u_skyStart;
uniform vec3 u_gradientTop;
uniform vec3 u_gradientBottom;
uniform float u_cloudAmount;
uniform float u_cloudSoftness;
uniform float u_cloudScale;
uniform float u_horizonGlow;
uniform float u_maskTolerance;
uniform float u_blend;

float hash(vec2 p) {
  uvec2 q = uvec2(ivec2(p) + 32768) * uvec2(1597334673u, 3812015801u);
  return float((q.x ^ q.y) * 1597334673u >> 8u) / 16777215.0;
}
float noise(vec2 p) {
  vec2 cell = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(cell), hash(cell + vec2(1,0)), f.x),
    mix(hash(cell + vec2(0,1)), hash(cell + vec2(1)), f.x), f.y);
}
float fbm(vec2 p) {
  float value = 0.0, amplitude = 0.5;
  mat2 rotateScale = mat2(1.58, 1.17, -1.17, 1.58);
  for (int octave = 0; octave < 4; octave++) {
    value += noise(p) * amplitude;
    p = rotateScale * p + vec2(7.3, 3.9);
    amplitude *= 0.5;
  }
  return value;
}
// Heaped clouds: round heads that stick out upwards, over a flatter base.
float cloudBody(vec2 p) {
  float mass = fbm(p * vec2(0.55, 0.9) + vec2(3.1, 8.7));
  float heads = 0.0, amplitude = 0.5;
  vec2 q = p * 2.1;
  for (int octave = 0; octave < 4; octave++) {
    heads += (1.0 - abs(noise(q) * 2.0 - 1.0)) * amplitude;
    q = q * 2.05 + vec2(1.7, 9.2);
    amplitude *= 0.5;
  }
  return mass * 0.72 + heads * 0.3;
}

// How much a color looks like sky: blue, or pale and not too dark.
float skyColor(vec3 c) {
  float high = max(c.r, max(c.g, c.b)), low = min(c.r, min(c.g, c.b));
  float saturation = high > 0.001 ? (high - low) / high : 0.0;
  float blue = smoothstep(0.0, 0.12, c.b - max(c.r * 1.02, c.g * 0.9)) * smoothstep(0.28, 0.6, high);
  float pale = smoothstep(0.38, 0.66, high) * (1.0 - smoothstep(0.12, 0.4, saturation));
  return max(blue, pale * mix(0.2, 1.0, u_maskTolerance));
}

void main() {
  vec4 sampleColor = texture(u_source, v_uv);
  vec3 source = sampleColor.rgb;
  float imageY = 1.0 - v_uv.y;
  float region = 1.0 - smoothstep(max(0.02, u_skyStart - 0.1), u_skyStart + 0.035, imageY);
  float skyPosition = clamp(imageY / max(u_skyStart, 0.001), 0.0, 1.0);

  // What lies around decides too, so a dark spot in the sky is no hole, and a white wall is no sky.
  float evidence = 0.0;
  vec3 mean = vec3(0.0);
  for (int k = 0; k < 16; k++) {
    float turn = float(k) * 2.39996323;
    vec2 offset = vec2(cos(turn), sin(turn)) * sqrt((float(k) + 0.5) / 16.0) * u_res.y * 0.035;
    vec3 near = texture(u_source, clamp(v_uv + offset / u_res, 0.5 / u_res, 1.0 - 0.5 / u_res)).rgb;
    evidence += skyColor(near) / 16.0;
    mean += near / 16.0;
  }
  float own = smoothstep(0.2, 0.55, skyColor(source));
  float around = smoothstep(0.3, 0.7, evidence);
  float smooth_ = 1.0 - smoothstep(0.16, 0.42, length(source - mean));
  float skyMask = region * own * around * smooth_ * u_blend;

  vec3 target = mix(u_gradientTop, u_gradientBottom, pow(skyPosition, 0.82));
  float near_ = (skyPosition - 0.95) / 0.22;
  float horizon = exp(-near_ * near_);
  target = mix(target, vec3(1.0, 0.82, 0.66), horizon * u_horizonGlow * 0.4);

  if (u_mode == 1 && u_cloudAmount > 0.0) {
    vec2 at = vec2(v_uv.x * u_res.x / max(u_res.y, 1.0), imageY) * u_cloudScale;
    // Clouds get flatter and smaller towards the horizon.
    at.y *= 1.0 + skyPosition * 0.9;
    at.x *= 1.0 + skyPosition * 0.35;
    float body = cloudBody(at);
    float cover = mix(0.74, 0.4, u_cloudAmount);
    float feather = mix(0.012, 0.13, u_cloudSoftness);
    float cloud = smoothstep(cover - feather, cover + feather, body);
    // Lit from above: what has cloud over it lies in shadow.
    float above = cloudBody(at - vec2(0.12, 0.34));
    float shade = smoothstep(-0.02, 0.16, above - cover + 0.02) * smoothstep(0.0, 0.2, body - cover + 0.04);
    vec3 shadow = mix(u_gradientTop, vec3(0.86, 0.88, 0.97), 0.72);
    vec3 lit = mix(vec3(1.0, 0.995, 0.98), vec3(1.0, 0.93, 0.85), horizon * u_horizonGlow);
    vec3 cloudColor = mix(lit, shadow, smoothstep(0.3, 0.42 + feather * 2.0, shade) * 0.85);
    target = mix(target, cloudColor, cloud);
  }

  fragColor = vec4(clamp(mix(source, target, skyMask), 0.0, 1.0), sampleColor.a);
}`;

let program: Program | null = null;
const getProgram = (gl: WebGL2RenderingContext): Program => {
  if (program) return program;
  program = linkProgram(gl, FS, [
    "u_source",
    "u_res",
    "u_mode",
    "u_skyStart",
    "u_gradientTop",
    "u_gradientBottom",
    "u_cloudAmount",
    "u_cloudSoftness",
    "u_cloudScale",
    "u_horizonGlow",
    "u_maskTolerance",
    "u_blend",
  ] as const);
  return program;
};

export const animeSkyGLAvailable = (): boolean => glAvailable();

export const renderAnimeSkyGL = (
  source: HTMLCanvasElement | OffscreenCanvas,
  width: number,
  height: number,
  clouds: boolean,
  skyStart: number,
  gradientTop: number[],
  gradientBottom: number[],
  cloudAmount: number,
  cloudSoftness: number,
  cloudScale: number,
  horizonGlow: number,
  maskTolerance: number,
  blend: number,
): HTMLCanvasElement | OffscreenCanvas | null => {
  const context = getGLCtx();
  if (!context) return null;
  const { gl, canvas } = context;
  const current = getProgram(gl),
    vao = getQuadVAO(gl);
  resizeGLCanvas(canvas, width, height);
  const sourceTexture = ensureTexture(gl, "animeSky:source", width, height);
  uploadSourceTexture(gl, sourceTexture, source);
  drawPass(
    gl,
    null,
    width,
    height,
    current,
    () => {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, sourceTexture.tex);
      gl.uniform1i(current.uniforms.u_source, 0);
      gl.uniform2f(current.uniforms.u_res, width, height);
      gl.uniform1i(current.uniforms.u_mode, clouds ? 1 : 0);
      gl.uniform1f(current.uniforms.u_skyStart, skyStart);
      gl.uniform3f(
        current.uniforms.u_gradientTop,
        gradientTop[0]! / 255,
        gradientTop[1]! / 255,
        gradientTop[2]! / 255,
      );
      gl.uniform3f(
        current.uniforms.u_gradientBottom,
        gradientBottom[0]! / 255,
        gradientBottom[1]! / 255,
        gradientBottom[2]! / 255,
      );
      gl.uniform1f(current.uniforms.u_cloudAmount, cloudAmount);
      gl.uniform1f(current.uniforms.u_cloudSoftness, cloudSoftness);
      gl.uniform1f(current.uniforms.u_cloudScale, cloudScale);
      gl.uniform1f(current.uniforms.u_horizonGlow, horizonGlow);
      gl.uniform1f(current.uniforms.u_maskTolerance, maskTolerance);
      gl.uniform1f(current.uniforms.u_blend, blend);
    },
    vao,
  );
  return readoutToCanvas(canvas, width, height);
};
