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

// Flattens texture and stops at borders: a bilateral filter, one axis at a time.
const BLUR_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;
uniform sampler2D u_input;
uniform vec2 u_res;
uniform vec2 u_axis;
uniform int u_radius;
void main() {
  vec4 center = texture(u_input, v_uv);
  vec4 total = center;
  float weightSum = 1.0;
  for (int offset = -12; offset <= 12; offset++) {
    if (offset == 0 || offset < -u_radius || offset > u_radius) continue;
    float distance = float(offset) / float(u_radius);
    vec4 near = texture(u_input, clamp(v_uv + u_axis * float(offset) / u_res, 0.5 / u_res, 1.0 - 0.5 / u_res));
    vec3 delta = near.rgb - center.rgb;
    float weight = exp(-distance * distance * 1.6 - dot(delta, delta) * 55.0);
    total += near * weight;
    weightSum += weight;
  }
  fragColor = total / weightSum;
}`;

const FINAL_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;
uniform sampler2D u_source;
uniform sampler2D u_structure;
uniform float u_shadowThreshold;
uniform float u_highlightThreshold;
uniform float u_shadowSteps;
uniform float u_highlightSteps;
uniform float u_edgeSoftness;
uniform float u_bandBias;
uniform vec3 u_shadowTint;
uniform vec3 u_highlightTint;
uniform float u_colorSeparation;
uniform int u_preserveSkin;
uniform float u_mix;

float lum(vec3 color) { return dot(color, vec3(0.2126, 0.7152, 0.0722)); }

float biasTone(float value) { return clamp(value + u_bandBias * (0.5 - value), 0.0, 1.0); }

float toneAt(ivec2 p) { return biasTone(lum(texelFetch(u_structure, p, 0).rgb)); }

// Rounds to a step, with a border as wide as a pixel or the wanted softness.
float quantizeRange(float value, float low, float high, float steps, float border) {
  float count = max(2.0, floor(steps + 0.5)) - 1.0;
  float span = max(high - low, 0.0001);
  float place = clamp((value - low) / span, 0.0, 1.0) * count;
  float width = clamp(border * count / span, 0.001, 0.5);
  float stepped = floor(place) + smoothstep(0.5 - width, 0.5 + width, fract(place));
  return mix(low, high, stepped / count);
}

float skinConfidence(vec3 source, float y) {
  float cb = source.b - y;
  float cr = source.r - y;
  return smoothstep(0.025, 0.09, cr) * (1.0 - smoothstep(0.3, 0.42, cr))
    * smoothstep(-0.3, -0.035, cb) * (1.0 - smoothstep(-0.035, 0.025, cb));
}

void main() {
  vec4 sampleColor = texture(u_source, v_uv);
  vec3 source = sampleColor.rgb;
  vec3 flat_ = texture(u_structure, v_uv).rgb;
  float value = lum(flat_);
  float biased = biasTone(value);
  float shadowEdge = min(u_shadowThreshold, u_highlightThreshold - 0.01);
  float highlightEdge = max(u_highlightThreshold, shadowEdge + 0.01);
  // fwidth can use one slope for a whole 2x2 quad. Use this pixel's row
  // and column, clamping the unpaired last column and top row.
  ivec2 p = ivec2(gl_FragCoord.xy), last = textureSize(u_structure, 0) - 1;
  float dx = toneAt(min(p ^ ivec2(1, 0), last)) - biased;
  float dy = toneAt(min(p ^ ivec2(0, 1), last)) - biased;
  float border = max((abs(dx) + abs(dy)) * 0.75, u_edgeSoftness * 0.25);

  float target;
  if (biased < shadowEdge) {
    target = quantizeRange(biased, min(0.055, shadowEdge * 0.3), shadowEdge, u_shadowSteps, border);
  } else if (biased < highlightEdge) {
    target = quantizeRange(biased, shadowEdge, highlightEdge, max(u_shadowSteps, u_highlightSteps), border);
  } else {
    target = quantizeRange(biased, highlightEdge, 0.97, u_highlightSteps, border);
  }

  // Scaling keeps the paint as pure in the shadow as in the light. Very dark pixels have no hue to keep.
  vec3 paint = mix(vec3(target), flat_ * (target / max(value, 0.02)), smoothstep(0.01, 0.06, value));
  float shadow = 1.0 - smoothstep(shadowEdge - border, shadowEdge + border, biased);
  float light = smoothstep(highlightEdge - border, highlightEdge + border, biased);
  // A cel has its own paint for the shadow, so the color multiplies, and stays as dark as it was.
  vec3 shadowPaint = paint * u_shadowTint / max(lum(u_shadowTint), 0.05);
  vec3 lightPaint = paint * u_highlightTint / max(lum(u_highlightTint), 0.05);
  vec3 authored = mix(paint, shadowPaint, shadow * u_colorSeparation);
  authored = mix(authored, lightPaint, light * u_colorSeparation);
  // Paint is purer than a photo.
  authored = mix(vec3(lum(authored)), authored, 1.22);

  if (u_preserveSkin == 1) {
    float skin = skinConfidence(flat_, value);
    authored = mix(authored, mix(flat_, paint, 0.6), skin * 0.7);
  }
  fragColor = vec4(clamp(mix(source, authored, u_mix), 0.0, 1.0), sampleColor.a);
}`;

type Cache = { blur: Program; final: Program };
let cache: Cache | null = null;
const getCache = (gl: WebGL2RenderingContext): Cache => {
  if (cache) return cache;
  cache = {
    blur: linkProgram(gl, BLUR_FS, ["u_input", "u_res", "u_axis", "u_radius"] as const),
    final: linkProgram(gl, FINAL_FS, [
      "u_source",
      "u_structure",
      "u_shadowThreshold",
      "u_highlightThreshold",
      "u_shadowSteps",
      "u_highlightSteps",
      "u_edgeSoftness",
      "u_bandBias",
      "u_shadowTint",
      "u_highlightTint",
      "u_colorSeparation",
      "u_preserveSkin",
      "u_mix",
    ] as const),
  };
  return cache;
};

export const animeToneBandsGLAvailable = (): boolean => glAvailable();

export const renderAnimeToneBandsGL = (
  source: HTMLCanvasElement | OffscreenCanvas,
  width: number,
  height: number,
  structureScale: number,
  shadowThreshold: number,
  highlightThreshold: number,
  shadowSteps: number,
  highlightSteps: number,
  edgeSoftness: number,
  bandBias: number,
  shadowTint: number[],
  highlightTint: number[],
  colorSeparation: number,
  preserveSkin: boolean,
  mixAmount: number,
): HTMLCanvasElement | OffscreenCanvas | null => {
  const context = getGLCtx();
  if (!context) return null;
  const { gl, canvas } = context;
  const programs = getCache(gl);
  const vao = getQuadVAO(gl);
  resizeGLCanvas(canvas, width, height);
  const sourceTexture = ensureTexture(gl, "animeToneBands:source", width, height);
  const horizontal = ensureTexture(gl, "animeToneBands:horizontal", width, height);
  const structure = ensureTexture(gl, "animeToneBands:structure", width, height);
  uploadSourceTexture(gl, sourceTexture, source);
  const radius = Math.max(1, Math.min(12, Math.round(structureScale)));

  const drawBlur = (
    input: WebGLTexture,
    target: ReturnType<typeof ensureTexture>,
    x: number,
    y: number,
  ) => {
    drawPass(
      gl,
      target,
      width,
      height,
      programs.blur,
      () => {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, input);
        gl.uniform1i(programs.blur.uniforms.u_input, 0);
        gl.uniform2f(programs.blur.uniforms.u_res, width, height);
        gl.uniform2f(programs.blur.uniforms.u_axis, x, y);
        gl.uniform1i(programs.blur.uniforms.u_radius, radius);
      },
      vao,
    );
  };
  // Twice, as one round leaves streaks along the axes.
  drawBlur(sourceTexture.tex, horizontal, 1, 0);
  drawBlur(horizontal.tex, structure, 0, 1);
  drawBlur(structure.tex, horizontal, 1, 0);
  drawBlur(horizontal.tex, structure, 0, 1);

  drawPass(
    gl,
    null,
    width,
    height,
    programs.final,
    () => {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, sourceTexture.tex);
      gl.uniform1i(programs.final.uniforms.u_source, 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, structure.tex);
      gl.uniform1i(programs.final.uniforms.u_structure, 1);
      gl.uniform1f(programs.final.uniforms.u_shadowThreshold, shadowThreshold);
      gl.uniform1f(programs.final.uniforms.u_highlightThreshold, highlightThreshold);
      gl.uniform1f(programs.final.uniforms.u_shadowSteps, shadowSteps);
      gl.uniform1f(programs.final.uniforms.u_highlightSteps, highlightSteps);
      gl.uniform1f(programs.final.uniforms.u_edgeSoftness, edgeSoftness);
      gl.uniform1f(programs.final.uniforms.u_bandBias, bandBias);
      gl.uniform3f(
        programs.final.uniforms.u_shadowTint,
        shadowTint[0]! / 255,
        shadowTint[1]! / 255,
        shadowTint[2]! / 255,
      );
      gl.uniform3f(
        programs.final.uniforms.u_highlightTint,
        highlightTint[0]! / 255,
        highlightTint[1]! / 255,
        highlightTint[2]! / 255,
      );
      gl.uniform1f(programs.final.uniforms.u_colorSeparation, colorSeparation);
      gl.uniform1i(programs.final.uniforms.u_preserveSkin, preserveSkin ? 1 : 0);
      gl.uniform1f(programs.final.uniforms.u_mix, mixAmount);
    },
    vao,
  );
  return readoutToCanvas(canvas, width, height);
};
