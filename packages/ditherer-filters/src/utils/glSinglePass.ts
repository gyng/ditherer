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
import { resetWithGL } from "../gl/lifetime";
import { shapeTexture } from "./shape";
import type { FilterCanvas } from "../filters/types";

type UniformSetter = (
  gl: WebGL2RenderingContext,
  uniforms: Record<string, WebGLUniformLocation | null>,
) => void;

/** Numbers from 0 to 255, four in each pixel. */
export type ShaderTable = { width: number; height: number; data: Uint8Array };

export const spatialIO = Symbol("spatialIO");
export type SpatialIO = { read?: boolean; write?: boolean; warm?: boolean };
type SinglePassOptions = {
  io?: SpatialIO | undefined;
  source: FilterCanvas;
  width: number;
  height: number;
  key: string;
  fragmentShader: string;
  variable?: boolean;
  uniformNames: readonly string[];
  setUniforms?: UniformSetter;
  /** Read between the pixels of the source, for effects that bend or project it. */
  smooth?: boolean;
  /** Drawn first, a third of the size, and handed to the others as `u_flow`. */
  flowShader?: string | undefined;
  /** Handed to the shaders as `u_flow` instead, for `texelFetch` from the first row on. */
  table?: ShaderTable | undefined;
  /** A top-down prior output, or null on the first draw of a feedback pass. */
  previous?: Uint8ClampedArray | null | undefined;
  /** Gives what is cut out the colors next to it first, or strokes that reach there would be black. */
  fill?: boolean;
  /** Hands the shaders how near each place is as `u_shape`, see `shapeTexture`. */
  shape?: boolean;
  /** Drawn over the result of `fragmentShader`, which it gets as `u_painted`. */
  finishShader?: string | undefined;
};

const FILL = `#version 300 es
precision highp float;
uniform sampler2D u_source;
out vec4 fragColor;
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy), last = textureSize(u_source, 0) - 1;
  fragColor = texelFetch(u_source, at, 0);
  if (fragColor.a > 0.1) return;
  for (float r = 1.5; r < 100.0; r *= 1.8) {
    vec4 sum = vec4(0.0);
    for (int i = 0; i < 12; i++) {
      float a = float(i) * 0.5235988 + r;
      vec4 n = texelFetch(u_source, clamp(at + ivec2(round(vec2(cos(a), sin(a)) * r)), ivec2(0), last), 0);
      sum += vec4(n.rgb, 1.0) * step(0.1, n.a);
    }
    if (sum.a > 0.0) { fragColor.rgb = sum.rgb / sum.a; return; }
  }
}`;

const variants = new Map<string, Program>();
resetWithGL(() => variants.clear());
const programs = new Map<string, Program>();

/**
 * Render a source-backed, full-screen WebGL2 filter pass. The helper owns only
 * shared pipeline plumbing; filter modules continue to own shader source,
 * controls, and all effect-specific uniforms.
 */
export const renderGLSinglePass = ({
  io,
  previous,
  flowShader,
  table,
  finishShader,
  source,
  width,
  height,
  key,
  fragmentShader,
  variable = false,
  uniformNames,
  setUniforms,
  smooth = false,
  fill = false,
  shape = false,
}: SinglePassOptions): FilterCanvas | null => {
  const context = getGLCtx();
  if (!context) return null;
  const { gl, canvas } = context;
  const programOf = (name: string, shader: string) => {
    const custom = variable && name === key;
    const pool = custom ? variants : programs;
    const id = custom ? shader : name;
    const known = pool.get(id);
    if (known) return known;
    const linked = linkProgram(gl, shader, [
      "u_source",
      "u_res",
      "u_flow",
      "u_painted",
      "u_shape",
      "u_hasShape",
      ...uniformNames,
    ]);
    if (custom && pool.size >= 16) {
      const [old, entry] = pool.entries().next().value!;
      gl.deleteProgram(entry.prog);
      pool.delete(old);
    }
    pool.set(id, linked);
    return linked;
  };

  if (io?.warm) {
    if (fill) programOf("glSinglePass:fill", FILL);
    programOf(key, fragmentShader);
    return source;
  }
  // The fill pass reads this texture into its own target before the main pass writes it.
  const shared = "resident:source";
  const uploaded = ensureTexture(gl, io?.read ? shared : `${key}:source`, width, height);
  if (io?.read) gl.bindTexture(gl.TEXTURE_2D, uploaded.tex);
  else uploadSourceTexture(gl, uploaded, source);
  const filtering = smooth ? gl.LINEAR : gl.NEAREST;
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filtering);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filtering);
  // Allocate before drawPass binds the destination. A first allocation
  // or a resize also binds the texture's private framebuffer.
  const history = previous ? ensureTexture(gl, `${key}:history`, width, height) : null;
  if (history && previous) {
    gl.bindTexture(gl.TEXTURE_2D, history.tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, previous);
  }
  resizeGLCanvas(canvas, width, height);
  const vao = getQuadVAO(gl);
  const target = (name: string, w: number, h: number) => {
    const texture = ensureTexture(gl, `${key}:${name}`, w, h);
    gl.bindTexture(gl.TEXTURE_2D, texture.tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    return texture;
  };
  const flow = flowShader
    ? target("flow", Math.max(1, Math.ceil(width / 3)), Math.max(1, Math.ceil(height / 3)))
    : table
      ? target("table", table.width, table.height)
      : null;
  if (table) {
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texSubImage2D(
      gl.TEXTURE_2D,
      0,
      0,
      0,
      table.width,
      table.height,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      table.data,
    );
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  }
  const painted = finishShader ? target("painted", width, height) : null;
  const draw = (program: Program, into: typeof flow, inputs: Record<string, typeof flow>) =>
    drawPass(
      gl,
      into,
      into?.w ?? width,
      into?.h ?? height,
      program,
      () => {
        for (const [unit, [name, texture]] of Object.entries(inputs).entries()) {
          if (texture) {
            gl.activeTexture(gl.TEXTURE0 + unit);
            gl.bindTexture(gl.TEXTURE_2D, texture.tex);
          }
          // A disabled shape sampler still participates in draw validation.
          // Reset absent inputs to the source on unit zero on every draw.
          // A filter can instead declare its own scalar shape option.
          if (!texture && name === "u_shape" && uniformNames.includes(name)) continue;
          const sampler = program.uniforms[name];
          if (sampler) gl.uniform1i(sampler, texture ? unit : 0);
        }
        gl.uniform2f(program.uniforms.u_res ?? null, width, height);
        gl.uniform1f(program.uniforms.u_hasShape ?? null, near ? 1 : 0);
        setUniforms?.(gl, program.uniforms);
      },
      vao,
    );
  let near: ReturnType<typeof shapeTexture> = null;
  let sourceTexture = uploaded;
  if (fill) {
    sourceTexture = target("filled", width, height);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filtering);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filtering);
    draw(programOf("glSinglePass:fill", FILL), sourceTexture, { u_source: uploaded });
  }
  near = shape ? shapeTexture(gl, sourceTexture, width, height) : null;
  if (flowShader) draw(programOf(`${key}:flow`, flowShader), flow, { u_source: sourceTexture });
  draw(
    programOf(key, fragmentShader),
    io?.write ? ensureTexture(gl, shared, width, height) : painted,
    {
      u_source: sourceTexture,
      u_flow: flow,
      u_shape: near,
      u_history: previous === undefined ? null : (history ?? sourceTexture),
    },
  );
  if (finishShader)
    draw(programOf(`${key}:finish`, finishShader), null, {
      u_source: sourceTexture,
      u_flow: flow,
      u_painted: painted,
      u_shape: near,
    });
  return io?.write ? source : readoutToCanvas(canvas, width, height);
};
