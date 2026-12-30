import { getExistingGLCtx } from "../gl/index";
import { releaseFloatTex, type ensureFloatTex } from "../gl/fft2d";
import { simulationFrames } from "../utils/simulationFrames";

// Two full-precision concentrations in framebuffer order. Do not round to
// half floats here. A small discrepancy can grow into a different pattern.
type Target = NonNullable<ReturnType<typeof ensureFloatTex>>;
export const reactionFrame = simulationFrames<Target>((slot) => {
  releaseFloatTex(`reactionDiffusion:A:${slot}`);
  releaseFloatTex(`reactionDiffusion:B:${slot}`);
  releaseFloatTex("reactionDiffusion:work");
});
export function readField(source: Target | ArrayBuffer) {
  if (source instanceof ArrayBuffer) return source;
  const gl = getExistingGLCtx()?.gl;
  if (!gl || gl.isContextLost() || !gl.isFramebuffer(source.fbo)) return null;
  const { w, h } = source;
  gl.bindFramebuffer(gl.FRAMEBUFFER, source.fbo);
  try {
    if (
      gl.getParameter(gl.IMPLEMENTATION_COLOR_READ_FORMAT) === gl.RG &&
      gl.getParameter(gl.IMPLEMENTATION_COLOR_READ_TYPE) === gl.FLOAT
    ) {
      const pixels = new Float32Array(w * h * 2);
      gl.readPixels(0, 0, w, h, gl.RG, gl.FLOAT, pixels);
      return gl.isContextLost() ? null : pixels.buffer;
    }
    // RGBA/FLOAT is portable even when the implementation does not
    // advertise an RG read format for an RG32F framebuffer.
    const pixels = new Float32Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.FLOAT, pixels);
    if (gl.isContextLost()) return null;
    const result = new Float32Array(w * h * 2);
    for (let i = 0; i < result.length; i += 2) {
      result[i] = pixels[2 * i];
      result[i + 1] = pixels[2 * i + 1];
    }
    return result.buffer;
  } finally {
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
}
export function restoreField(gl: WebGL2RenderingContext, target: Target, pixels: ArrayBuffer) {
  gl.bindTexture(gl.TEXTURE_2D, target.tex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  try {
    gl.texSubImage2D(
      gl.TEXTURE_2D,
      0,
      0,
      0,
      target.w,
      target.h,
      gl.RG,
      gl.FLOAT,
      new Float32Array(pixels),
    );
  } finally {
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  }
}
