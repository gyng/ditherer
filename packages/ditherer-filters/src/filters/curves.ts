import { resetWithGL } from "../gl/lifetime";
import { STRING, RANGE, ENUM, CURVE, PALETTE } from "../constants/controlTypes";
import { nearest } from "../palettes/index";
import { logFilterBackend } from "../utils/index";
import { defineFilter } from "./types";
import { applyPalettePassToCanvas, paletteIsIdentity } from "../palettes/backend";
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

const CHANNEL = {
  RGB: "RGB",
  R: "R",
  G: "G",
  B: "B",
  LUMA: "LUMA",
};

const CHANNEL_ID: Record<string, number> = { RGB: 0, R: 1, G: 2, B: 3, LUMA: 4, REFERENCE: 5 };

const DEFAULT_POINTS = JSON.stringify([
  [0, 0],
  [255, 255],
]);

/** The editor stores bytes. Older saved curves use fractions throughout. */
export function parseCurvePoints(value: string): [number, number][] {
  const fallback: [number, number][] = [
    [0, 0],
    [255, 255],
  ];
  let pairs: number[][];
  try {
    const entries: unknown = JSON.parse(value);
    if (!Array.isArray(entries)) return fallback;
    pairs = entries
      .filter((entry) => Array.isArray(entry) && entry.length >= 2)
      .map(([x, y]) => [Number(x), Number(y)])
      .filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y));
  } catch {
    return fallback;
  }
  if (pairs.length < 2) return fallback;

  // [0,1] lifts black by one byte in a byte curve, but to white in a
  // normalized one. Choose the units once for the entire curve.
  const scale = pairs.every(([x, y]) => x <= 1 && y <= 1) ? 255 : 1;
  const byte = (n: number) => Math.max(0, Math.min(255, Math.round(n * scale)));
  const points = pairs
    .map(([x, y]): [number, number] => [byte(x), byte(y)])
    .sort((a, b) => a[0] - b[0]);
  if (points[0][0] !== 0) points.unshift([0, points[0][1]]);
  if (points[points.length - 1][0] !== 255) points.push([255, points[points.length - 1][1]]);
  return points;
}

const buildCurveLut = (points: [number, number][]) => {
  const lut = new Uint8Array(256);
  let seg = 0;

  for (let x = 0; x < 256; x++) {
    while (seg < points.length - 2 && x > points[seg + 1][0]) seg++;
    const [x0, y0] = points[seg];
    const [x1, y1] = points[Math.min(seg + 1, points.length - 1)];
    const t = x1 === x0 ? 0 : (x - x0) / (x1 - x0);
    lut[x] = Math.max(0, Math.min(255, Math.round(y0 + (y1 - y0) * t)));
  }

  return lut;
};

export const optionTypes = {
  channel: {
    type: ENUM,
    options: [
      { name: "RGB", value: CHANNEL.RGB },
      { name: "Red", value: CHANNEL.R },
      { name: "Green", value: CHANNEL.G },
      { name: "Blue", value: CHANNEL.B },
      {
        name: "Match reference image",
        value: "REFERENCE",
        desc: "Match each RGB channel to another picture. Only the curves are saved.",
      },
      { name: "Luma", value: CHANNEL.LUMA },
    ],
    default: CHANNEL.RGB,
    desc: "Which channel is remapped by the curve",
  },
  reference: {
    type: STRING,
    default: "",
    referenceImage: true,
    visibleWhen: (o: { channel?: unknown }) => o.channel === "REFERENCE",
    desc: "Match the input to a local image. Saved as JSON containing three arrays of 33 channel values, from 0 to 255.",
  },
  amount: {
    type: RANGE,
    range: [0, 100],
    step: 1,
    default: 80,
    visibleWhen: (o: { channel?: unknown }) => o.channel === "REFERENCE",
    desc: "Strength of the reference grade",
  },
  points: {
    visibleWhen: (o: { channel?: unknown }) => o.channel !== "REFERENCE",
    type: CURVE,
    default: DEFAULT_POINTS,
    desc: "Tone curve editor. Points are still stored as JSON pairs for saved chains and URLs.",
  },
  palette: { type: PALETTE, default: nearest, desc: "Optional output palette and quantization" },
};

export const defaults = {
  reference: "",
  amount: 80,
  channel: optionTypes.channel.default,
  points: optionTypes.points.default,
  palette: { ...optionTypes.palette.default, options: { levels: 256 } },
};

// 256×1 RGBA LUT texture is sampled via texelFetch — one lookup per channel.
const CURVES_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_source;
uniform sampler2D u_lut;     // 256×1 RGBA LUT
uniform int   u_channel;     // 0 RGB, 1 R, 2 G, 3 B, 4 LUMA
uniform float u_levels;

float lutSample(float v) {
  int idx = int(clamp(floor(v * 255.0 + 0.5), 0.0, 255.0));
  return texelFetch(u_lut, ivec2(idx, 0), 0).r;
}

void main() {
  vec4 c = texture(u_source, v_uv);
  vec3 rgb = c.rgb;

  if(u_channel==5){
    for(int i=0;i<3;i++)rgb[i]=texelFetch(u_lut,ivec2(int(floor(rgb[i]*255.0+0.5)),0),0)[i];
  }else if (u_channel == 0) {
    rgb = vec3(lutSample(rgb.r), lutSample(rgb.g), lutSample(rgb.b));
  } else if (u_channel == 1) {
    rgb.r = lutSample(rgb.r);
  } else if (u_channel == 2) {
    rgb.g = lutSample(rgb.g);
  } else if (u_channel == 3) {
    rgb.b = lutSample(rgb.b);
  } else {
    // LUMA mode: build scale = mappedLum/lum and apply uniformly.
    float lum = 0.2126 * rgb.r + 0.7152 * rgb.g + 0.0722 * rgb.b;
    float mapped = lutSample(lum);
    vec3 scaled = clamp(rgb * (mapped / max(lum, 1e-6)), 0.0, 1.0);
    // Black has no color to scale, so near it the lifted value is a gray.
    rgb = mix(vec3(mapped), scaled, clamp(lum * 50.0, 0.0, 1.0));
  }

  if (u_levels > 1.5) {
    float q = u_levels - 1.0;
    rgb = floor(rgb * q + 0.5) / q;
  }
  fragColor = vec4(clamp(rgb, 0.0, 1.0), c.a);
}
`;

type Cache = { cv: Program };
let _cache: Cache | null = null;
let _lutTex: WebGLTexture | null = null;

const initCache = (gl: WebGL2RenderingContext): Cache => {
  if (_cache) return _cache;
  _cache = {
    cv: linkProgram(gl, CURVES_FS, ["u_source", "u_lut", "u_channel", "u_levels"] as const),
  };
  return _cache;
};

const ensureLutTex = (gl: WebGL2RenderingContext): WebGLTexture | null => {
  if (_lutTex) return _lutTex;
  const tex = gl.createTexture();
  if (!tex) return null;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  _lutTex = tex;
  return tex;
};

const uploadLut = (gl: WebGL2RenderingContext, tex: WebGLTexture, lut: Uint8Array) => {
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, lut);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
};

function curveTable(options: Record<string, unknown>) {
  const lut = new Uint8Array(1024);
  if (options.channel !== "REFERENCE") {
    const line = buildCurveLut(parseCurvePoints(String(options.points ?? DEFAULT_POINTS)));
    for (let x = 0; x < 256; x++) lut[4 * x] = line[x];
    return lut;
  }
  let channels: number[][] = [];
  try {
    const data = JSON.parse(String(options.reference));
    if (
      Array.isArray(data) &&
      data.length === 3 &&
      data.every(
        (row) =>
          Array.isArray(row) &&
          row.length === 33 &&
          row.every((n) => Number.isFinite(n) && n >= 0 && n <= 255),
      )
    )
      channels = data;
  } catch {
    /* An empty reference leaves the image as is. */
  }
  const amount = Math.max(0, Math.min(1, Number(options.amount ?? 80) / 100));
  for (let x = 0; x < 256; x++) {
    const i = x >> 3,
      t = (x % 8) / (i === 31 ? 7 : 8);
    for (let c = 0; c < 3; c++) {
      const row = channels[c];
      lut[4 * x + c] = row ? Math.round(x + amount * (row[i] + t * (row[i + 1] - row[i]) - x)) : x;
    }
  }
  return lut;
}
const curves = (input: any, options: typeof defaults = defaults) => {
  const { channel, palette } = options;
  const W = input.width;
  const H = input.height;
  const lut = curveTable(options);

  const ctx = getGLCtx();
  if (!ctx) return input;
  const { gl, canvas } = ctx;
  const cache = initCache(gl);
  const vao = getQuadVAO(gl);
  const lutTex = ensureLutTex(gl);
  if (!lutTex) return input;
  uploadLut(gl, lutTex, lut);
  resizeGLCanvas(canvas, W, H);
  const sourceTex = ensureTexture(gl, "curves:source", W, H);
  uploadSourceTexture(gl, sourceTex, input);

  const identity = paletteIsIdentity(palette);
  drawPass(
    gl,
    null,
    W,
    H,
    cache.cv,
    () => {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, sourceTex.tex);
      gl.uniform1i(cache.cv.uniforms.u_source, 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, lutTex);
      gl.uniform1i(cache.cv.uniforms.u_lut, 1);
      gl.uniform1i(cache.cv.uniforms.u_channel, CHANNEL_ID[channel] ?? 0);
      const pOpts = (palette as { options?: { levels?: number } }).options;
      gl.uniform1f(cache.cv.uniforms.u_levels, identity ? (pOpts?.levels ?? 256) : 256);
    },
    vao,
  );

  const rendered = readoutToCanvas(canvas, W, H);
  if (!rendered) return input;
  const out = identity ? rendered : applyPalettePassToCanvas(rendered, W, H, palette);
  logFilterBackend("Curves", "WebGL2", `channel=${channel}${identity ? "" : " +palettePass"}`);
  return out ?? input;
};

export default defineFilter({
  name: "Curves",
  func: curves,
  optionTypes,
  options: defaults,
  defaults,
  requiresGL: true,
  colorOperation: (o) =>
    paletteIsIdentity(o.palette as Parameters<typeof paletteIsIdentity>[0])
      ? { kind: "curve", channel: CHANNEL_ID[String(o.channel)] ?? 0, lut: curveTable(o) }
      : undefined,
});

resetWithGL(() => {
  _lutTex = null;
});
