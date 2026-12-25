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
import type { FilterCanvas } from "../filters/types";

type UniformSetter = (
  gl: WebGL2RenderingContext,
  uniforms: Record<string, WebGLUniformLocation | null>,
) => void;

type SinglePassOptions = {
  source: FilterCanvas;
  width: number;
  height: number;
  key: string;
  fragmentShader: string;
  uniformNames: readonly string[];
  setUniforms?: UniformSetter;
  /** Read between the pixels of the source, for effects that bend or project it. */
  smooth?: boolean;
  /** Drawn first, a third of the size, and handed to the others as `u_flow`. */
  flowShader?: string | undefined;
  /** Draws that one in full size, for a shader that keeps a table in it. */
  flowInFull?: boolean;
  /** Drawn over the result of `fragmentShader`, which it gets as `u_painted`. */
  finishShader?: string | undefined;
};

const programs = new Map<string, Program>();

/**
 * Render a source-backed, full-screen WebGL2 filter pass. The helper owns only
 * shared pipeline plumbing; filter modules continue to own shader source,
 * controls, and all effect-specific uniforms.
 */
export const renderGLSinglePass = ({
  flowShader,
  flowInFull = false,
  finishShader,
  source,
  width,
  height,
  key,
  fragmentShader,
  uniformNames,
  setUniforms,
  smooth = false,
}: SinglePassOptions): FilterCanvas | null => {
  const context = getGLCtx();
  if (!context) return null;
  const { gl, canvas } = context;
  const programOf = (name: string, shader: string) => {
    const known = programs.get(name);
    if (known) return known;
    const linked = linkProgram(gl, shader, [
      "u_source",
      "u_res",
      "u_flow",
      "u_painted",
      ...uniformNames,
    ]);
    programs.set(name, linked);
    return linked;
  };

  const sourceTexture = ensureTexture(gl, `${key}:source`, width, height);
  uploadSourceTexture(gl, sourceTexture, source);
  if (smooth) {
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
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
    ? flowInFull
      ? target("flow", Math.max(16, width), Math.max(8, height))
      : target("flow", Math.max(1, Math.ceil(width / 3)), Math.max(1, Math.ceil(height / 3)))
    : null;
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
          if (!texture) continue;
          gl.activeTexture(gl.TEXTURE0 + unit);
          gl.bindTexture(gl.TEXTURE_2D, texture.tex);
          gl.uniform1i(program.uniforms[name] ?? null, unit);
        }
        gl.uniform2f(program.uniforms.u_res ?? null, width, height);
        setUniforms?.(gl, program.uniforms);
      },
      vao,
    );
  if (flowShader) draw(programOf(`${key}:flow`, flowShader), flow, { u_source: sourceTexture });
  draw(programOf(key, fragmentShader), painted, { u_source: sourceTexture, u_flow: flow });
  if (finishShader)
    draw(programOf(`${key}:finish`, finishShader), null, {
      u_source: sourceTexture,
      u_flow: flow,
      u_painted: painted,
    });
  return readoutToCanvas(canvas, width, height);
};
