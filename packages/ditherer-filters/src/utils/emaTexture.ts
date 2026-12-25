import { ensureTexture, type TexEntry } from "../gl/index";

const floats = new WeakSet<TexEntry>();

/**
 * Uploads the running average of the input as it is, in 32-bit floats: turning it into
 * half floats takes the browser three times as long as the upload. Such a texture can be
 * read in every browser with WebGL2, but not smoothed. Shaders multiply what they read
 * with `scale` to get 0 to 1.
 */
export const uploadEma = (
  gl: WebGL2RenderingContext,
  name: string,
  ema: Float32Array,
  width: number,
  height: number,
): { tex: WebGLTexture; scale: number } => {
  const entry = ensureTexture(gl, `${name}32f`, width, height);
  gl.bindTexture(gl.TEXTURE_2D, entry.tex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  if (floats.has(entry)) {
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, gl.RGBA, gl.FLOAT, ema);
  } else {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, width, height, 0, gl.RGBA, gl.FLOAT, ema);
    floats.add(entry);
  }
  return { tex: entry.tex, scale: 1 / 255 };
};
