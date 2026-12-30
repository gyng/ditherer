import { resetWithGL } from "../gl/lifetime";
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
  type TexEntry,
} from "../gl/index";
import { takePooledCanvas } from "../utils/index";

// Text is drawn heavier or lighter depending on how bright it is, in at most this many steps.
export const SHADES = 8;

/** An empty canvas for text, on the page or in a worker. */
const createTextContext = (width: number, height: number) => {
  const canvas = takePooledCanvas(width, height);
  // Clears what an earlier use left.
  canvas.width = width;
  return canvas.getContext("2d", { willReadFrequently: true }) as
    | CanvasRenderingContext2D
    | OffscreenCanvasRenderingContext2D
    | null;
};

/** How far glyphs reach out of their cell, in pixels. */
type Reach = { left: number; right: number; up: number; down: number };
type Atlas = {
  key: string;
  texture: TexEntry;
  reach: Reach;
  tileWidth: number;
  tileHeight: number;
  columns: number;
};

let atlas: Atlas | null = null;
// Glyphs that cannot be drawn from an atlas, so that they are not tried for every frame.
let refusedKey = "";

/**
 * Draws every glyph in every shade once. Gives null for glyphs with colors of their own, as emoji
 * have, and for ones that reach further than the cells around theirs.
 */
const getAtlas = (
  gl: WebGL2RenderingContext,
  glyphs: readonly string[],
  size: number,
): Atlas | null => {
  const key = [size, ...glyphs].join("\n");
  if (key === refusedKey) return null;
  if (atlas?.key === key) {
    const { texture } = atlas;
    if (ensureTexture(gl, "ascii:atlas", texture.w, texture.h) === texture) return atlas;
  }
  refusedKey = key;

  const drawn = drawTextAtlas(glyphs, size, gl.getParameter(gl.MAX_TEXTURE_SIZE));
  if (!drawn) return null;
  const { context, reach, tileWidth, tileHeight, columns } = drawn;
  const texture = ensureTexture(gl, "ascii:atlas", context.canvas.width, context.canvas.height);
  uploadSourceTexture(gl, texture, context.canvas);
  atlas = { key, texture, reach, tileWidth, tileHeight, columns };
  refusedKey = "";
  return atlas;
};

// Both renderers must use the same font, glyph coverage and overshoot.
export function drawTextAtlas(
  glyphs: readonly string[],
  size: number,
  maxHeight: number,
  maxPixels = Infinity,
) {
  const ruler = createTextContext(1, 1);
  if (!ruler) return null;
  const font = `${size}px monospace`;
  ruler.font = font;
  ruler.textBaseline = "top";
  const reach: Reach = { left: 0, right: 0, up: 0, down: 0 };
  for (const glyph of glyphs) {
    const box = ruler.measureText(glyph);
    // One more pixel, for the soft edge.
    reach.left = Math.max(reach.left, Math.ceil(box.actualBoundingBoxLeft + 1));
    reach.right = Math.max(reach.right, Math.ceil(box.actualBoundingBoxRight + 1 - size));
    reach.up = Math.max(reach.up, Math.ceil(box.actualBoundingBoxAscent + 1));
    reach.down = Math.max(reach.down, Math.ceil(box.actualBoundingBoxDescent + 1 - size));
  }
  if (Math.max(reach.left, reach.right, reach.up, reach.down) > size) return null;

  const tileWidth = reach.left + size + reach.right;
  const tileHeight = reach.up + size + reach.down;
  const tiles = glyphs.length * SHADES;
  const columns = Math.min(tiles, Math.floor(2048 / tileWidth));
  const width = columns * tileWidth;
  const height = Math.ceil(tiles / columns) * tileHeight;
  if (height > maxHeight || width * height > maxPixels) return null;
  const context = createTextContext(width, height);
  if (!context) return null;
  context.font = font;
  context.textBaseline = "top";
  for (let tile = 0; tile < tiles; tile += 1) {
    const value = Math.round(((tile % SHADES) * 255) / (SHADES - 1));
    context.fillStyle = `rgb(${value},${value},${value})`;
    const x = (tile % columns) * tileWidth + reach.left;
    const y = Math.floor(tile / columns) * tileHeight + reach.up;
    context.fillText(glyphs[Math.floor(tile / SHADES)], x, y);
  }
  // Text without colors of its own is as gray as it was asked to be.
  const { data } = context.getImageData(0, 0, width, height);
  for (let i = 0; i < data.length; i += 4) {
    if (data[i] !== data[i + 1] || data[i] !== data[i + 2]) return null;
  }

  return { context, data, reach, tileWidth, tileHeight, columns };
}

/** The color that a CSS color paints with. What it does not understand is black, as in a canvas. */
let lastPaint: { css: string; color: readonly number[] } | null = null;
export const paintOf = (css: string): readonly number[] => {
  if (lastPaint?.css === css) return lastPaint.color;
  const context = createTextContext(1, 1);
  if (!context) return [0, 0, 0, 1];
  context.fillStyle = css;
  context.fillRect(0, 0, 1, 1);
  const color = Array.from(context.getImageData(0, 0, 1, 1).data, (value) => value / 255);
  lastPaint = { css, color };
  return color;
};

// One pixel for each cell. The first row of these is the top one of the picture.
const CELLS_FS = `#version 300 es
precision highp float;
precision highp int;
out vec4 fragColor;
uniform sampler2D u_source;
uniform vec2 u_res;
uniform int u_size;
uniform int u_glyphs;
uniform float u_sourceInfluence;
uniform float u_textDensity;
uniform int u_coloring; // 0 gray, 1 source, 2 green
uniform bool u_picksGlyph;

float whole(float value) { return floor(value + 0.5); }

void main() {
  ivec2 res = ivec2(u_res);
  ivec2 start = ivec2(gl_FragCoord.xy) * u_size;
  ivec2 end = min(start + u_size, res);
  vec4 sum = vec4(0.0);
  for (int y = start.y; y < end.y; y++) {
    for (int x = start.x; x < end.x; x++) {
      sum += floor(texelFetch(u_source, ivec2(x, res.y - 1 - y), 0) * 255.0 + 0.5);
    }
  }
  vec4 mean = sum / float((end.x - start.x) * (end.y - start.y));
  float lum = dot(mean.rgb, vec3(0.2126, 0.7152, 0.0722));
  float effective = lum / 255.0 * u_sourceInfluence + (1.0 - u_sourceInfluence);

  vec4 color = vec4(vec3(whole(lum)), 255.0);
  if (u_coloring == 1) color = vec4(floor(mean.rgb + 0.5), mean.a);
  if (u_coloring == 2) {
    float green = whole(effective * 220.0);
    color = vec4(whole(green * 0.05), green, whole(green * 0.05), 255.0);
  }
  if (!u_picksGlyph) {
    fragColor = color / 255.0;
    return;
  }
  float density = clamp(1.0 - pow(max(1.0 - effective, 0.0), u_textDensity), 0.0, 1.0);
  int glyph = int(whole(density * float(u_glyphs - 1)));
  float shade = floor(whole(dot(color.rgb, vec3(0.2126, 0.7152, 0.0722))) * ${SHADES}.0 / 256.0);
  fragColor = vec4(float(glyph % 256), float(glyph / 256), shade, 255.0) / 255.0;
}`;

const TEXT_FS = `#version 300 es
precision highp float;
precision highp int;
out vec4 fragColor;
uniform sampler2D u_colors;
uniform sampler2D u_picks;
uniform sampler2D u_atlas;
uniform vec2 u_res;
uniform int u_size;
uniform ivec4 u_reach; // left, right, up, down
uniform int u_columns;
uniform vec4 u_background;

void main() {
  ivec2 here = ivec2(gl_FragCoord.x, u_res.y - gl_FragCoord.y);
  ivec2 cell = here / u_size;
  ivec2 cells = textureSize(u_picks, 0);
  ivec2 tileSize = ivec2(u_reach.x + u_size + u_reach.y, u_reach.z + u_size + u_reach.w);
  int atlasHeight = textureSize(u_atlas, 0).y;
  vec4 result = vec4(u_background.rgb * u_background.a, u_background.a);
  // Glyphs that reach into this cell, in the order in which text is written.
  ivec2 from = max(cell - ivec2(u_reach.y > 0, u_reach.w > 0), ivec2(0));
  ivec2 to = min(cell + ivec2(u_reach.x > 0, u_reach.z > 0), cells - 1);
  for (int y = from.y; y <= to.y; y++) {
    for (int x = from.x; x <= to.x; x++) {
      ivec2 at = here - ivec2(x, y) * u_size + u_reach.xz;
      if (any(lessThan(at, ivec2(0))) || any(greaterThanEqual(at, tileSize))) continue;
      ivec3 pick = ivec3(texelFetch(u_picks, ivec2(x, y), 0).rgb * 255.0 + 0.5);
      int tile = (pick.r + pick.g * 256) * ${SHADES} + pick.b;
      ivec2 place = ivec2(tile % u_columns, tile / u_columns) * tileSize + at;
      vec4 color = texelFetch(u_colors, ivec2(x, y), 0);
      float cover = color.a * texelFetch(u_atlas, ivec2(place.x, atlasHeight - 1 - place.y), 0).a;
      result = vec4(color.rgb * cover, cover) + result * (1.0 - cover);
    }
  }
  fragColor = result.a > 0.0 ? vec4(result.rgb / result.a, result.a) : vec4(0.0);
}`;

let programs: { cells: Program; text: Program } | null = null;

type AsciiGLOptions = {
  size: number;
  sourceInfluence: number;
  textDensity: number;
  coloring: "gray" | "source" | "green";
  background: string;
};

/** Writes the picture as text, or gives null when the glyphs have to be drawn one by one. */
export const renderAsciiGL = (
  source: HTMLCanvasElement | OffscreenCanvas,
  width: number,
  height: number,
  glyphs: readonly string[],
  { size, sourceInfluence, textDensity, coloring, background }: AsciiGLOptions,
): HTMLCanvasElement | OffscreenCanvas | null => {
  const context = getGLCtx();
  if (!context) return null;
  const { gl, canvas } = context;
  const letters = getAtlas(gl, glyphs, size);
  if (!letters) return null;
  programs ??= {
    cells: linkProgram(gl, CELLS_FS, [
      "u_source",
      "u_res",
      "u_size",
      "u_glyphs",
      "u_sourceInfluence",
      "u_textDensity",
      "u_coloring",
      "u_picksGlyph",
    ]),
    text: linkProgram(gl, TEXT_FS, [
      "u_colors",
      "u_picks",
      "u_atlas",
      "u_res",
      "u_size",
      "u_reach",
      "u_columns",
      "u_background",
    ]),
  };
  const { cells, text } = programs;
  const vao = getQuadVAO(gl);
  const picture = ensureTexture(gl, "ascii:source", width, height);
  uploadSourceTexture(gl, picture, source);
  const columns = Math.ceil(width / size);
  const rows = Math.ceil(height / size);
  const colors = ensureTexture(gl, "ascii:colors", columns, rows);
  const picks = ensureTexture(gl, "ascii:picks", columns, rows);

  for (const target of [colors, picks]) {
    drawPass(
      gl,
      target,
      columns,
      rows,
      cells,
      () => {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, picture.tex);
        gl.uniform1i(cells.uniforms.u_source, 0);
        gl.uniform2f(cells.uniforms.u_res, width, height);
        gl.uniform1i(cells.uniforms.u_size, size);
        gl.uniform1i(cells.uniforms.u_glyphs, glyphs.length);
        gl.uniform1f(cells.uniforms.u_sourceInfluence, sourceInfluence);
        gl.uniform1f(cells.uniforms.u_textDensity, textDensity);
        gl.uniform1i(cells.uniforms.u_coloring, ["gray", "source", "green"].indexOf(coloring));
        gl.uniform1i(cells.uniforms.u_picksGlyph, target === picks ? 1 : 0);
      },
      vao,
    );
  }

  resizeGLCanvas(canvas, width, height);
  drawPass(
    gl,
    null,
    width,
    height,
    text,
    () => {
      [colors, picks, letters.texture].forEach((texture, unit) => {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, texture.tex);
      });
      gl.uniform1i(text.uniforms.u_colors, 0);
      gl.uniform1i(text.uniforms.u_picks, 1);
      gl.uniform1i(text.uniforms.u_atlas, 2);
      gl.uniform2f(text.uniforms.u_res, width, height);
      gl.uniform1i(text.uniforms.u_size, size);
      const { left, right, up, down } = letters.reach;
      gl.uniform4i(text.uniforms.u_reach, left, right, up, down);
      gl.uniform1i(text.uniforms.u_columns, letters.columns);
      gl.uniform4fv(text.uniforms.u_background, paintOf(background));
    },
    vao,
  );
  return readoutToCanvas(canvas, width, height);
};

resetWithGL(() => {
  atlas = null;
  refusedKey = "";
});
