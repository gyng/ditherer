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

// Zigzag line pattern: luminance drives line thickness, sawtooth
// displaces the ridge along its tangent direction. Output is black/white with
// smooth edges.
const FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;
uniform sampler2D u_source;
uniform vec2  u_res;
uniform float u_lineSpacing;
uniform float u_amplitude;
uniform float u_cosA;
uniform float u_sinA;

void main() {
  vec2 px = v_uv * u_res;
  float jsX = floor(px.x);
  float jsY = u_res.y - 1.0 - floor(px.y);

  vec3 src = texture(u_source, vec2((jsX + 0.5) / u_res.x, 1.0 - (jsY + 0.5) / u_res.y)).rgb * 255.0;
  float luma = src.r * 0.2126 + src.g * 0.7152 + src.b * 0.0722;
  float darkness = 1.0 - luma / 255.0;

  float perpDist = jsX * u_sinA - jsY * u_cosA;
  float parDist  = jsX * u_cosA + jsY * u_sinA;

  float period = u_lineSpacing * 2.0;
  float rawMod = mod(parDist, period);
  float sawPhase = mod(rawMod + period, period);
  float sawValue = sawPhase < (period * 0.5)
    ? (sawPhase / (period * 0.5)) * u_amplitude
    : ((period - sawPhase) / (period * 0.5)) * u_amplitude;

  // Bend first and then look for the nearest line, or lines break off where the
  // zigzag leaves the strip of its own line.
  float bent = perpDist + sawValue - u_amplitude * 0.5;
  float offset = bent - floor(bent / u_lineSpacing + 0.5) * u_lineSpacing;

  float reach = darkness * u_lineSpacing * 0.4;
  // The offset is measured straight across the base line, where a pixel on a
  // slanted stroke spans more. Ink is the part of that span the lines cover.
  float slope = u_amplitude / u_lineSpacing;
  float span = sqrt(1.0 + slope * slope);
  float ink = 0.0;
  for (int line = -3; line <= 3; line++) {
    float d = offset + float(line) * u_lineSpacing;
    ink += max(0.0, min(reach, d + span * 0.5) - max(-reach, d - span * 0.5));
  }
  ink = min(1.0, ink / span);
  fragColor = vec4(vec3(1.0 - ink), texture(u_source, v_uv).a);
}
`;

type Cache = { prog: Program };
let _cache: Cache | null = null;
const initCache = (gl: WebGL2RenderingContext): Cache => {
  if (_cache) return _cache;
  _cache = {
    prog: linkProgram(gl, FS, [
      "u_source",
      "u_res",
      "u_lineSpacing",
      "u_amplitude",
      "u_cosA",
      "u_sinA",
    ] as const),
  };
  return _cache;
};

export const zigzagGLAvailable = (): boolean => glAvailable();

export const renderZigzagGL = (
  source: HTMLCanvasElement | OffscreenCanvas,
  width: number,
  height: number,
  lineSpacing: number,
  amplitude: number,
  angleRad: number,
): HTMLCanvasElement | OffscreenCanvas | null => {
  const ctx = getGLCtx();
  if (!ctx) return null;
  const { gl, canvas } = ctx;
  const cache = initCache(gl);
  const vao = getQuadVAO(gl);
  resizeGLCanvas(canvas, width, height);
  const sourceTex = ensureTexture(gl, "zigzag:source", width, height);
  uploadSourceTexture(gl, sourceTex, source);
  drawPass(
    gl,
    null,
    width,
    height,
    cache.prog,
    () => {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, sourceTex.tex);
      gl.uniform1i(cache.prog.uniforms.u_source, 0);
      gl.uniform2f(cache.prog.uniforms.u_res, width, height);
      gl.uniform1f(cache.prog.uniforms.u_lineSpacing, lineSpacing);
      gl.uniform1f(cache.prog.uniforms.u_amplitude, amplitude);
      gl.uniform1f(cache.prog.uniforms.u_cosA, Math.cos(angleRad));
      gl.uniform1f(cache.prog.uniforms.u_sinA, Math.sin(angleRad));
    },
    vao,
  );
  return readoutToCanvas(canvas, width, height);
};
