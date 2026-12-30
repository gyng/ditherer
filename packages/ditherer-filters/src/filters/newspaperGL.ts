import { screenAxis, turnPlateGL } from "../utils/screenAxis";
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

// Aged newsprint look: locally averaged tone controls circular dot area on a
// rotatable screen, with fixed per-cell displacement and an optional fold.
// A solid of newspaper black has a density of about 1.05, far from black.
export const NEWS_INK = [84, 82, 79];
const FS = `#version 300 es
precision highp float;
precision highp int;
in vec2 v_uv;
out vec4 fragColor;
uniform sampler2D u_source;
uniform vec2  u_res;
uniform float u_dotSize;
uniform vec3 u_screenAngle;
uniform float u_yellowing;
uniform float u_foldCrease;
uniform float u_inkSmear;

float mulberryFirst(int seed) {
  uint s = uint(seed) + 0x6D2B79F5u;
  uint t = (s ^ (s >> 15u)) * (1u | s);
  t = ((t ^ (t >> 7u)) * (61u | t)) ^ t;
  t = t ^ (t >> 14u);
  return float(t) / 4294967296.0;
}

float sampleLuma(float sx, float sy) {
  float x = clamp(sx, 0.0, u_res.x - 1.0);
  float y = clamp(sy, 0.0, u_res.y - 1.0);
  vec3 c = texelFetch(u_source, ivec2(floor(x + 0.5), u_res.y - 1.0 - ceil(y - 0.5)), 0).rgb;
  return dot(round(c * 255.0), vec3(2126.0,7152.0,722.0));
}

${turnPlateGL}

float sampleCellLuma(vec2 gridCentre, vec3 angle) {
  uint total = 0u;
  for (int sy = -1; sy <= 1; sy++) {
    for (int sx = -1; sx <= 1; sx++) {
      vec2 gridSample = gridCentre + vec2(float(sx), float(sy)) * u_dotSize / 3.0;
      vec2 sourceSample = rotatePoint(gridSample, angle * vec3(1,-1,1), 6.0) + u_res * 0.5;
      total += uint(sampleLuma(sourceSample.x, sourceSample.y));
    }
  }
  return float(total) / 22950000.0;
}

// Ink on a newspaper spreads: a 50% tint prints as 76%, a 10% one as 23%
// (CGATS TR 002, coldset on newsprint).
float dotGain(float c) {
  return c + c * (1.0 - c) * (1.056 + 0.34 * (1.0 - 2.0 * c));
}

void main() {
  vec2 ppx = v_uv * u_res;
  float jsX = floor(ppx.x);
  float jsY = u_res.y - 1.0 - floor(ppx.y);
  vec3 angle = u_screenAngle;
  vec2 gridPoint = rotatePoint(vec2(jsX, jsY) - u_res * 0.5, angle, 2.0);

  vec3 paper = vec3(
    floor(240.0 - u_yellowing * 20.0 + 0.5),
    floor(235.0 - u_yellowing * 30.0 + 0.5),
    floor(220.0 - u_yellowing * 60.0 + 0.5)
  );
  vec3 outRgb = paper;

  // Dots of the containing cell and its 8 neighbours. Beyond 78% ink they
  // overlap and leave white holes, so black prints solid.
  float cover = 0.0;
  float own_cx = floor(gridPoint.x / u_dotSize) * u_dotSize;
  float own_cy = floor(gridPoint.y / u_dotSize) * u_dotSize;
  for (int iy = -1; iy <= 1; iy++) {
    for (int ix = -1; ix <= 1; ix++) {
      float cx = own_cx + float(ix) * u_dotSize;
      float cy = own_cy + float(iy) * u_dotSize;
      vec2 gridCentre = vec2(cx, cy) + u_dotSize * 0.5;

      int seed1 = int(cx) * 31 + int(cy) * 997 + 42;
      int seed2 = int(cx) * 101 + int(cy) * 211 + 1337;
      vec2 smear = (vec2(mulberryFirst(seed1), mulberryFirst(seed2)) - 0.5) * u_inkSmear * 3.0;
      float dist = length(gridPoint - gridCentre - smear);
      // Skip nine source samples for a dot that cannot reach here.
      if (dist > 0.7072 * u_dotSize + 0.5) continue;
      float ink = dotGain(1.0 - sampleCellLuma(gridCentre, angle));
      if (ink <= 0.0) continue;
      if (ink >= 1.0) { cover = 1.0; continue; }
      float hole = 1.0 - ink;
      float radius = ink < 0.7853982
        ? sqrt(ink / 3.1415927)
        : 0.7071068 - 0.5 * sqrt(hole) * (1.0 - 0.49 * hole);
      float edge = clamp(radius * u_dotSize - dist + 0.5, 0.0, 1.0);
      cover = max(cover, edge * min(1.0, ink * u_dotSize * u_dotSize));
    }
  }
  outRgb = mix(paper, vec3(${NEWS_INK.join(".0, ")}.0), cover);

  // Fold creases at the centre cross.
  if (u_foldCrease > 0.0) {
    float creaseDarken = u_foldCrease * 40.0;
    float distH = abs(jsY - u_res.y * 0.5);
    float distV = abs(jsX - u_res.x * 0.5);
    float crease = max(0.0, 1.0 - min(distH, distV) / 8.0) * creaseDarken;
    outRgb = max(vec3(0.0), outRgb - floor(crease + 0.5));
  }

  outRgb = clamp(floor(outRgb + 0.5), 0.0, 255.0);
  fragColor = vec4(outRgb / 255.0, texture(u_source, v_uv).a);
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
      "u_dotSize",
      "u_screenAngle",
      "u_yellowing",
      "u_foldCrease",
      "u_inkSmear",
    ] as const),
  };
  return _cache;
};

export const newspaperGLAvailable = (): boolean => glAvailable();

export const renderNewspaperGL = (
  source: HTMLCanvasElement | OffscreenCanvas,
  width: number,
  height: number,
  dotSize: number,
  screenAngle: number,
  yellowing: number,
  foldCrease: number,
  inkSmear: number,
): HTMLCanvasElement | OffscreenCanvas | null => {
  const ctx = getGLCtx();
  if (!ctx) return null;
  const { gl, canvas } = ctx;
  const cache = initCache(gl);
  const vao = getQuadVAO(gl);
  resizeGLCanvas(canvas, width, height);
  const sourceTex = ensureTexture(gl, "newspaper:source", width, height);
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
      gl.uniform1f(cache.prog.uniforms.u_dotSize, dotSize);
      gl.uniform3f(cache.prog.uniforms.u_screenAngle, ...screenAxis(screenAngle, width, height));
      gl.uniform1f(cache.prog.uniforms.u_yellowing, yellowing);
      gl.uniform1f(cache.prog.uniforms.u_foldCrease, foldCrease);
      gl.uniform1f(cache.prog.uniforms.u_inkSmear, inkSmear);
    },
    vao,
  );
  return readoutToCanvas(canvas, width, height);
};
