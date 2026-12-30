import { takeReadbackContext } from "./readbackContext";
import { releasePooledCanvas } from "./index";
import type { FilterCanvas } from "../filters/types";
import {
  drawPass,
  ensureTexture,
  getGLCtx,
  getQuadVAO,
  linkProgram,
  type Program,
} from "../gl/index";

type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Samples taken along each side of the image. Enough for a dense trace at any size. */
const SAMPLE_SIDE = 288;
export const scopeSampleCount = (width: number, height: number) =>
  Math.min(SAMPLE_SIDE, width) * Math.min(SAMPLE_SIDE, height);

export function scopeLayout(
  width: number,
  height: number,
  layout: string,
  size: number,
  glass: boolean,
) {
  const corner = layout === "CORNER";
  const short = Math.min(width, height);
  const side = corner ? short * size : short;
  const margin = corner ? short * 0.03 : 0;
  const w = corner ? side : width;
  const h = corner ? side : height;
  const left = corner ? width - w - margin : 0;
  const top = corner ? height - h - margin : 0;
  const cx = left + w / 2;
  const cy = top + h / 2 + (glass ? side * 0.02 : 0);
  const radius = side * (glass ? 0.36 : 0.44);
  return { cx, cy, radius, side, left, top, w, h, corner };
}

export const scopeTint = (glass: boolean, trace: string) =>
  glass ? (trace === "CYAN" ? [53, 224, 255] : null) : trace === "GREEN" ? [70, 255, 130] : null;

type Position = { cx: number; cy: number; radius: number };
export type ScopeBeam = { image: ImageData; left: number; top: number; full: boolean };
export type PreparedScope = { pixels: Uint8ClampedArray; beam: ScopeBeam };

export const traceSize = (radius: number) => Math.max(8, Math.min(512, Math.round(radius * 2)));
export const haloSize = (radius: number) => Math.max(1, radius / 160);
export const beamBounds = ({ cx, cy, radius }: Position, halo: number) => {
  const left = Math.floor(cx - radius - halo);
  const top = Math.floor(cy - radius - halo);
  return {
    left,
    top,
    width: Math.ceil(cx + radius + halo) - left,
    height: Math.ceil(cy + radius + halo) - top,
  };
};

/** Rec. 709 colour difference, each about -0.5 to 0.5. */
export const chroma = (r: number, g: number, b: number): { cb: number; cr: number } => {
  const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return { cb: (b - y) / 1.8556 / 255, cr: (r - y) / 1.5748 / 255 };
};

/** Slightly more than full-strength magenta and green reach, the furthest out. */
const FULL_SCALE = 0.62;

/** Where a colour lands, as a fraction of the scope's radius. Up is towards red. */
export const scopePoint = (r: number, g: number, b: number): { x: number; y: number } => {
  const { cb, cr } = chroma(r, g, b);
  return { x: cb / FULL_SCALE, y: -cr / FULL_SCALE };
};

export const SCOPE_TARGETS = [
  { label: "R", rgb: [255, 0, 0] },
  { label: "Mg", rgb: [255, 0, 255] },
  { label: "B", rgb: [0, 0, 255] },
  { label: "Cy", rgb: [0, 255, 255] },
  { label: "G", rgb: [0, 255, 0] },
  { label: "Yl", rgb: [255, 255, 0] },
] as const;

/** Compass degrees, clockwise from the top. */
export const bearing = (x: number, y: number): number =>
  ((Math.atan2(x, -y) * 180) / Math.PI + 360) % 360;

export type ScopeReading = {
  /** Bearing of the average colour, or null for a neutral image. */
  hue: number | null;
  /** Distance of the average pixel from the centre, 0 to 1. */
  saturation: number;
  luminance: number;
  clipped: number;
};

/** Reads an even grid of pixels, never blended ones: blending would invent colours. */
export const sampleImage = (input: FilterCanvas): Uint8ClampedArray => {
  const width = Math.min(SAMPLE_SIDE, input.width);
  const height = Math.min(SAMPLE_SIDE, input.height);
  const context = takeReadbackContext(width, height);
  if (!context) throw Error("Cannot sample a vectorscope without a canvas");
  context.clearRect(0, 0, width, height);
  context.imageSmoothingEnabled = false;
  context.drawImage(input, 0, 0, width, height);
  const pixels = context.getImageData(0, 0, width, height).data;
  releasePooledCanvas(context.canvas);
  return pixels;
};

export const readScope = (pixels: Uint8ClampedArray): ScopeReading => {
  let count = 0;
  let sumX = 0;
  let sumY = 0;
  let reach = 0;
  let light = 0;
  let clipped = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] === 0) continue;
    const r = pixels[i];
    const g = pixels[i + 1];
    const b = pixels[i + 2];
    const { x, y } = scopePoint(r, g, b);
    count += 1;
    sumX += x;
    sumY += y;
    reach += Math.hypot(x, y);
    light += (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    if (Math.max(r, g, b) === 255 || Math.max(r, g, b) === 0) clipped += 1;
  }
  if (count === 0) return { hue: null, saturation: 0, luminance: 0, clipped: 0 };
  const x = sumX / count;
  const y = sumY / count;
  return {
    hue: Math.hypot(x, y) < 0.005 ? null : bearing(x, y),
    saturation: Math.min(1, reach / count),
    luminance: light / count,
    clipped: clipped / count,
  };
};

/** Smaller traces are drawn sooner than they are sent to the GPU and back. */
export const MIN_GPU_RADIUS = 200;

/** How strong the halo is next to the beam. */
export const HALO = 0.18;

const BEAM_FS = `#version 300 es
precision highp float;
uniform sampler2D u_trace;
uniform vec2 u_corner;
uniform float u_side;
uniform float u_halo;
out vec4 fragColor;

vec4 beam(vec2 p) {
  vec2 at = (p - u_corner) / u_side;
  if (any(lessThan(at, vec2(0.0))) || any(greaterThan(at, vec2(1.0)))) return vec4(0.0);
  return texture(u_trace, at);
}

void main() {
  // Rows from the top down, as they are read back.
  vec2 p = gl_FragCoord.xy;
  vec4 light = beam(p) + ${HALO} * (
    beam(p + vec2(u_halo, 0.0)) + beam(p - vec2(u_halo, 0.0)) +
    beam(p + vec2(0.0, u_halo)) + beam(p - vec2(0.0, u_halo)));
  light = min(light, 1.0);
  fragColor = light.a > 0.0 ? vec4(light.rgb / light.a, light.a) : vec4(0.0);
}
`;

let _beam: Program | null = null;

/**
 * The beam with its halo, added up on the GPU, and where to draw it. It comes back as
 * pixels: a canvas onto which one of the GPU is drawn moves there itself, where it gives
 * the lines and letters that follow other edges.
 */
const renderBeam = (
  trace: ImageData,
  { cx, cy, radius }: { cx: number; cy: number; radius: number },
  halo: number,
) => {
  const context = getGLCtx();
  if (!context) return null;
  const { gl } = context;
  _beam ??= linkProgram(gl, BEAM_FS, ["u_trace", "u_corner", "u_side", "u_halo"]);
  const { uniforms } = _beam;
  const { left, top, width, height } = beamBounds({ cx, cy, radius }, halo);
  const texture = ensureTexture(gl, "vectorscope:trace", trace.width, trace.height);
  gl.bindTexture(gl.TEXTURE_2D, texture.tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  // Premultiplied, or empty points would darken those next to them.
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, trace);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);

  const target = ensureTexture(gl, "vectorscope:beam", width, height);
  drawPass(
    gl,
    target,
    width,
    height,
    _beam,
    () => {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texture.tex);
      gl.uniform1i(uniforms.u_trace, 0);
      gl.uniform2f(uniforms.u_corner, cx - radius - left, cy - radius - top);
      gl.uniform1f(uniforms.u_side, radius * 2);
      gl.uniform1f(uniforms.u_halo, halo);
    },
    getQuadVAO(gl),
  );
  const image = new ImageData(width, height);
  gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(image.data.buffer));
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return gl.isContextLost() ? null : { image, left, top };
};

// Keep the hit test in double precision on both paths. A one-cell
// difference can move an entire solid colour to an adjacent point.
export function traceCell(pixels: Uint8ClampedArray, i: number, side: number, zoom: number) {
  const point = scopePoint(pixels[i], pixels[i + 1], pixels[i + 2]);
  const half = side / 2;
  const x = Math.floor(half + point.x * zoom * half);
  const y = Math.floor(half + point.y * zoom * half);
  return (x + 0.5 - half) ** 2 + (y + 0.5 - half) ** 2 > half * half ? -1 : y * side + x;
}

type TraceStyle = {
  zoom: number;
  intensity: number;
  tint: readonly number[] | null;
  useGL?: boolean;
};

function rasterTrace(
  pixels: Uint8ClampedArray,
  side: number,
  { zoom, intensity, tint }: TraceStyle,
) {
  const hits = new Float32Array(side * side * 4);
  let count = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] === 0) continue;
    count += 1;
    const at = traceCell(pixels, i, side, zoom) * 4;
    if (at < 0) continue;
    hits[at] += pixels[i];
    hits[at + 1] += pixels[i + 1];
    hits[at + 2] += pixels[i + 2];
    hits[at + 3] += 1;
  }
  if (count === 0) return;

  const image = new ImageData(side, side);
  // One pixel in this many lights a point halfway, whatever the image or scope size.
  const gain = (intensity * side * side * 0.02) / count;
  for (let at = 0; at < hits.length; at += 4) {
    const weight = hits[at + 3];
    if (weight === 0) continue;
    const peak = Math.max(hits[at], hits[at + 1], hits[at + 2], 1);
    for (let channel = 0; channel < 3; channel += 1) {
      image.data[at + channel] = tint ? tint[channel] : 60 + (195 * hits[at + channel]) / peak;
    }
    image.data[at + 3] = 255 * (1 - Math.exp(-weight * gain - 0.12));
  }

  return image;
}

/** Add the beam and halo before painting the instrument's labels. */
export const drawTrace = (
  context: Context,
  pixels: Uint8ClampedArray,
  position: Position,
  style: TraceStyle,
  prepared?: ScopeBeam,
) => {
  const { cx, cy, radius } = position;
  const image = prepared?.image ?? rasterTrace(pixels, traceSize(radius), style);
  if (!image) return;
  const halo = haloSize(radius);
  const beam = prepared
    ? prepared.full
      ? prepared
      : null
    : style.useGL !== false && radius >= MIN_GPU_RADIUS
      ? renderBeam(image, position, halo)
      : null;
  context.save();
  context.globalCompositeOperation = "lighter";
  const drawn = beam?.image ?? image;
  const traceContext = takeReadbackContext(drawn.width, drawn.height);
  if (!traceContext) {
    context.restore();
    return;
  }
  const trace = traceContext.canvas;
  traceContext.putImageData(drawn, 0, 0);
  if (beam) {
    context.drawImage(trace, beam.left, beam.top);
    context.restore();
    releasePooledCanvas(trace);
    return;
  }
  context.imageSmoothingEnabled = true;
  context.drawImage(trace, cx - radius, cy - radius, radius * 2, radius * 2);
  context.globalAlpha = HALO;
  for (const [dx, dy] of [
    [-halo, 0],
    [halo, 0],
    [0, -halo],
    [0, halo],
  ]) {
    context.drawImage(trace, cx - radius + dx, cy - radius + dy, radius * 2, radius * 2);
  }
  context.restore();
  releasePooledCanvas(trace);
};
