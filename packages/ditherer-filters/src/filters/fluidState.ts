import { simulationFrames } from "../utils/simulationFrames";
import { releaseFloatTex, type ensureFloatTex } from "../gl/fft2d";
import { getExistingGLCtx } from "../gl/index";
type Target = NonNullable<ReturnType<typeof ensureFloatTex>>;
type Fields = { dens: Target; vel: Target };
export const fluidFrame = simulationFrames<Fields>((slot) => {
  for (const name of ["densA", "densB", "velA", "velB"])
    releaseFloatTex(`stableFluids:${name}:${slot}`);
  releaseFloatTex("stableFluids:density");
  releaseFloatTex("stableFluids:velocity");
});

// Both textures are RGBA16F. Store only velocity XY and density, retaining
// their native half bits and framebuffer orientation across renderer changes.
export function readFluid({ dens, vel }: Fields) {
  const gl = getExistingGLCtx()?.gl;
  if (!gl || gl.isContextLost() || !gl.isFramebuffer(dens.fbo) || !gl.isFramebuffer(vel.fbo))
    return null;
  const { w, h } = dens;
  const result = new Uint32Array(w * h * 2);
  const plane = new Uint16Array(w * h * 4);
  try {
    gl.bindFramebuffer(gl.FRAMEBUFFER, vel.fbo);
    if (gl.getParameter(gl.IMPLEMENTATION_COLOR_READ_TYPE) !== gl.HALF_FLOAT) return null;
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.HALF_FLOAT, plane);
    const packed = new Uint32Array(plane.buffer);
    for (let i = 0; i < result.length; i += 2) result[i] = packed[i];
    gl.bindFramebuffer(gl.FRAMEBUFFER, dens.fbo);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.HALF_FLOAT, plane);
    for (let i = 0; i < result.length; i += 2) result[i + 1] = plane[2 * i] | 0x3c000000;
    return gl.isContextLost() ? null : result.buffer;
  } finally {
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
}

export function restoreFluid(
  gl: WebGL2RenderingContext,
  { dens, vel }: Fields,
  pixels: ArrayBuffer,
) {
  const { w, h } = dens;
  const field = new Uint16Array(pixels);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  try {
    gl.bindTexture(gl.TEXTURE_2D, vel.tex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RGBA, gl.HALF_FLOAT, field);
    const density = new Uint16Array(field.length);
    for (let i = 0; i < field.length; i += 4) density[i] = field[i + 2];
    gl.bindTexture(gl.TEXTURE_2D, dens.tex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RGBA, gl.HALF_FLOAT, density);
  } finally {
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  }
}
