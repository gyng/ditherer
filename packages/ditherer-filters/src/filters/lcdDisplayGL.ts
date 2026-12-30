import { PALETTE_NEAREST_GLSL } from "../palettes/backend";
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

// Magnified emitter renderer. In white, every layout gives off as much red as
// green and blue. A PenTile cell has one green and shares its red and blue with
// the next cell, so those two are twice the size of a green. In the diamond
// layout the greens lie on the corners between them.
const LCD_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_source;
uniform vec2  u_res;
uniform float u_pixelSize;
uniform int   u_layout;       // 0 STRIPE, 1 PENTILE, 2 DIAMOND
uniform float u_brightness;
uniform float u_gapDarkness;
uniform float u_levels;
${PALETTE_NEAREST_GLSL}

// The picture is scaled to the panel, so a cell shows the mean of its area.
vec3 cellColor(vec2 corner) {
  vec3 sum = vec3(0.0);
  for (int j = 0; j < 3; j++) for (int i = 0; i < 3; i++) {
    vec2 at = corner + floor(u_pixelSize * (vec2(i, j) + 0.5) / 3.0 + 0.001);
    at = clamp(at, vec2(0.0), u_res - 1.0);
    vec4 taken = texture(u_source, vec2((at.x + 0.5) / u_res.x, 1.0 - (at.y + 0.5) / u_res.y));
    sum += taken.rgb * taken.a;
  }
  return sum / 9.0;
}

// How much of a pixel lies between two places in the cell.
float covered(float from, float to, float x) {
  return clamp(min(to * u_pixelSize, x + 1.0) - max(from * u_pixelSize, x), 0.0, 1.0);
}

void main() {
  vec2 px = v_uv * u_res;
  // Count rows from the top.
  vec2 p = vec2(floor(px.x), u_res.y - 1.0 - floor(px.y));
  vec2 cell = floor(p / u_pixelSize);
  vec2 corner = cell * u_pixelSize;
  vec2 at = (p - corner + 0.5) / u_pixelSize;
  // The share of the pixel that lies on a color. Without it, few pixels to a cell would tint white.
  float share = 1.0;
  int channel = -1;
  if (u_layout == 0) {
    vec2 local = (p - corner) / u_pixelSize;
    float within = fract(local.x * 3.0);
    if (local.y >= 0.06 && local.y <= 0.94 && within >= 0.06 && within <= 0.94)
      channel = int(local.x * 3.0);
  } else if (u_layout == 1) {
    if (at.y >= 0.06 && at.y <= 0.94) {
      float big = covered(0.02, 0.62, p.x - corner.x), small = covered(0.68, 0.98, p.x - corner.x);
      channel = small > big ? 1 : mod(cell.x + cell.y, 2.0) < 0.5 ? 0 : 2;
      share = max(small, big);
    }
  } else {
    vec2 middle = abs(at - 0.5), side = 0.5 - middle;
    // The two never touch, so a pixel lies on one of them at most.
    float big = 0.46 - middle.x - middle.y, small = 0.325 - side.x - side.y;
    channel = mod(cell.x + cell.y, 2.0) < 0.5 ? 0 : 2;
    share = clamp(0.5 + max(big, small) * u_pixelSize / 1.4142, 0.0, 1.0);
    if (small > big) {
      channel = 1;
      corner = (floor(cell + at + 0.5) - 0.5) * u_pixelSize;
      corner = floor(corner);
    }
  }
  vec3 light = min(cellColor(corner) * u_brightness, vec3(1.0));
  float alpha = texture(u_source, vec2((p.x + 0.5) / u_res.x, 1.0 - (p.y + 0.5) / u_res.y)).a;
  // The matrix gives off no light. What it shows leaks from the cell.
  vec3 leak = light * 0.12 * (1.0 - u_gapDarkness);
  vec3 rgb = leak;
  if (channel >= 0) {
    vec3 on = vec3(channel == 0, channel == 1, channel == 2) * light;
    rgb = mix(leak, on, pow(share, 1.0 / 2.2));
  }
  rgb = nearestRGB(rgb, u_levels);
  fragColor = vec4(rgb, alpha);
}
`;

type Cache = { prog: Program };
let _cache: Cache | null = null;

const initCache = (gl: WebGL2RenderingContext): Cache => {
  if (_cache) return _cache;
  _cache = {
    prog: linkProgram(gl, LCD_FS, [
      "u_source",
      "u_res",
      "u_pixelSize",
      "u_layout",
      "u_brightness",
      "u_gapDarkness",
      "u_levels",
    ] as const),
  };
  return _cache;
};

export const lcdDisplayGLAvailable = (): boolean => glAvailable();

export const LCD_LAYOUT_ID: Record<string, number> = {
  STRIPE: 0,
  PENTILE: 1,
  DIAMOND: 2,
};

export const renderLcdDisplayGL = (
  source: HTMLCanvasElement | OffscreenCanvas,
  width: number,
  height: number,
  pixelSize: number,
  subpixelLayout: string,
  brightness: number,
  gapDarkness: number,
  levels: number,
): HTMLCanvasElement | OffscreenCanvas | null => {
  const layoutId = LCD_LAYOUT_ID[subpixelLayout];
  if (layoutId === undefined) return null;
  const ctx = getGLCtx();
  if (!ctx) return null;
  const { gl, canvas } = ctx;
  const cache = initCache(gl);
  const vao = getQuadVAO(gl);

  resizeGLCanvas(canvas, width, height);
  const sourceTex = ensureTexture(gl, "lcdDisplay:source", width, height);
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
      gl.uniform1f(cache.prog.uniforms.u_pixelSize, pixelSize);
      gl.uniform1i(cache.prog.uniforms.u_layout, layoutId);
      gl.uniform1f(cache.prog.uniforms.u_brightness, brightness);
      gl.uniform1f(cache.prog.uniforms.u_gapDarkness, gapDarkness);
      gl.uniform1f(cache.prog.uniforms.u_levels, levels);
    },
    vao,
  );

  return readoutToCanvas(canvas, width, height);
};
