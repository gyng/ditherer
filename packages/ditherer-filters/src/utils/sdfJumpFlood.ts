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
  type TexEntry,
} from "../gl/index";
import type { FilterCanvas } from "../filters/types";

// Boundary feature transform for a thresholded source image. Each boundary
// texel is a site; jump flooding propagates the nearest one across the image.
// RG is the offset to that site in whole pixels, which RGBA16F holds exactly up
// to 2048 (a position between 0 and 1 is off by half a pixel at 1280). B is 1
// inside the mask, A is 1 once a site is known.
export const SEED_FS = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_source;
uniform vec2 u_res;
uniform float u_threshold;

float maskAt(ivec2 p) {
  vec3 c = texelFetch(u_source, clamp(p, ivec2(0), ivec2(u_res) - 1), 0).rgb;
  return dot(c, vec3(0.2126, 0.7152, 0.0722)) >= u_threshold ? 1.0 : 0.0;
}

void main() {
  ivec2 p = ivec2(floor(v_uv * u_res));
  float inside = maskAt(p);
  bool boundary = false;
  const ivec2 offsets[4] = ivec2[4](
    ivec2(-1, 0), ivec2(1, 0), ivec2(0, -1), ivec2(0, 1)
  );
  for (int i = 0; i < 4; i++) {
    ivec2 q = p + offsets[i];
    if (q.x < 0 || q.y < 0 || q.x >= int(u_res.x) || q.y >= int(u_res.y)) {
      boundary = boundary || inside > 0.5;
    } else {
      boundary = boundary || abs(maskAt(q) - inside) > 0.5;
    }
  }
  fragColor = vec4(0.0, 0.0, inside, boundary ? 1.0 : 0.0);
}
`;

export const JFA_FS = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_input;
uniform vec2 u_res;
uniform float u_step;

void main() {
  ivec2 p = ivec2(floor(v_uv * u_res));
  vec4 best = texelFetch(u_input, p, 0);
  float inside = best.b;
  float bestDistance = best.a < 0.5 ? 1e20 : dot(best.rg, best.rg);

  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      if (x == 0 && y == 0) continue;
      ivec2 jump = ivec2(x, y) * int(u_step);
      ivec2 q = p + jump;
      if (q.x < 0 || q.y < 0 || q.x >= int(u_res.x) || q.y >= int(u_res.y)) continue;
      vec4 candidate = texelFetch(u_input, q, 0);
      if (candidate.a < 0.5) continue;
      candidate = vec4(candidate.rg + vec2(jump), candidate.ba);
      float candidateDistance = dot(candidate.rg, candidate.rg);
      if (candidateDistance < bestDistance) {
        bestDistance = candidateDistance;
        best = candidate;
      }
    }
  }
  fragColor = vec4(best.rg, inside, best.a);
}
`;

type Cache = { seed: Program; jump: Program };
let cache: Cache | null = null;

const getPrograms = (gl: WebGL2RenderingContext): Cache => {
  if (cache) return cache;
  cache = {
    seed: linkProgram(gl, SEED_FS, ["u_source", "u_res", "u_threshold"]),
    jump: linkProgram(gl, JFA_FS, ["u_input", "u_res", "u_step"]),
  };
  return cache;
};

export type SdfFieldOptions = {
  gl: WebGL2RenderingContext;
  sourceTexture: TexEntry;
  width: number;
  height: number;
  threshold: number;
  key: string;
};

/** Build an approximate signed-distance feature transform on the GPU. */
export const buildSdfField = ({
  gl,
  sourceTexture,
  width,
  height,
  threshold,
  key,
}: SdfFieldOptions): TexEntry | null => {
  const fieldA = ensureFloatTexture(gl, `${key}:sdfA`, width, height);
  const fieldB = ensureFloatTexture(gl, `${key}:sdfB`, width, height);
  if (!fieldA || !fieldB) return null;

  const programs = getPrograms(gl);
  const vao = getQuadVAO(gl);
  drawPass(
    gl,
    fieldA,
    width,
    height,
    programs.seed,
    () => {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, sourceTexture.tex);
      gl.uniform1i(programs.seed.uniforms.u_source, 0);
      gl.uniform2f(programs.seed.uniforms.u_res, width, height);
      gl.uniform1f(programs.seed.uniforms.u_threshold, threshold);
    },
    vao,
  );

  let source = fieldA;
  let target = fieldB;
  let step = 1;
  while (step * 2 < Math.max(width, height)) step *= 2;
  for (; step >= 1; step = Math.floor(step / 2)) {
    drawPass(
      gl,
      target,
      width,
      height,
      programs.jump,
      () => {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, source.tex);
        gl.uniform1i(programs.jump.uniforms.u_input, 0);
        gl.uniform2f(programs.jump.uniforms.u_res, width, height);
        gl.uniform1f(programs.jump.uniforms.u_step, step);
      },
      vao,
    );
    [source, target] = [target, source];
  }

  // JFA+1 refinement removes most of the small errors left by the logarithmic
  // schedule while retaining the same parallel gather pattern.
  drawPass(
    gl,
    target,
    width,
    height,
    programs.jump,
    () => {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, source.tex);
      gl.uniform1i(programs.jump.uniforms.u_input, 0);
      gl.uniform2f(programs.jump.uniforms.u_res, width, height);
      gl.uniform1f(programs.jump.uniforms.u_step, 1);
    },
    vao,
  );
  return target;
};

// Shared shader helpers. Coordinates are framebuffer/texture coordinates;
// returned distance is negative inside the source mask and positive outside.
export const SDF_GLSL = `
float signedDistanceAt(sampler2D field, ivec2 p, vec2 res) {
  ivec2 q = clamp(p, ivec2(0), ivec2(res) - 1);
  vec4 site = texelFetch(field, q, 0);
  float distancePx = site.a < 0.5 ? max(res.x, res.y) : length(site.rg);
  return site.b > 0.5 ? -distancePx : distancePx;
}
`;

type UniformSetter = (
  gl: WebGL2RenderingContext,
  uniforms: Record<string, WebGLUniformLocation | null>,
) => void;

type RenderSdfEffectOptions = {
  source: FilterCanvas;
  width: number;
  height: number;
  key: string;
  threshold: number;
  fragmentShader: string;
  uniformNames: readonly string[];
  setUniforms?: UniformSetter;
};

const effectPrograms = new Map<string, Program>();

/** Render a full-screen effect backed by the shared boundary feature field. */
export const renderSdfEffect = ({
  source,
  width,
  height,
  key,
  threshold,
  fragmentShader,
  uniformNames,
  setUniforms,
}: RenderSdfEffectOptions): FilterCanvas | null => {
  const context = getGLCtx();
  if (!context) return null;
  const { gl, canvas } = context;
  resizeGLCanvas(canvas, width, height);

  const sourceTexture = ensureTexture(gl, `${key}:source`, width, height);
  uploadSourceTexture(gl, sourceTexture, source);
  const field = buildSdfField({
    gl,
    sourceTexture,
    width,
    height,
    threshold,
    key,
  });
  if (!field) return null;

  let program = effectPrograms.get(key);
  if (!program) {
    program = linkProgram(gl, fragmentShader, ["u_source", "u_sdf", "u_res", ...uniformNames]);
    effectPrograms.set(key, program);
  }
  const activeProgram = program;
  const vao = getQuadVAO(gl);
  drawPass(
    gl,
    null,
    width,
    height,
    activeProgram,
    () => {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, sourceTexture.tex);
      gl.uniform1i(activeProgram.uniforms.u_source, 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, field.tex);
      gl.uniform1i(activeProgram.uniforms.u_sdf, 1);
      gl.uniform2f(activeProgram.uniforms.u_res, width, height);
      setUniforms?.(gl, activeProgram.uniforms);
    },
    vao,
  );
  return readoutToCanvas(canvas, width, height);
};
