import { takeReadbackContext } from "../utils/readbackContext";
import { ACTION, BOOL, ENUM, RANGE } from "../constants/controlTypes";
import { defineFilter, type FilterOptionValues } from "./types";
import { cloneCanvas, logFilterBackend, releasePooledCanvas } from "../utils/index";
import { sourcePixels } from "../utils/sourcePixels";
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

export const LAYOUT = {
  CENTER_STACK: "CENTER_STACK",
  GRID_2X2: "GRID_2X2",
  GRID_3X3: "GRID_3X3",
  PIP: "PIP",
};

type Rect = { x: number; y: number; w: number; h: number };

export const clamp255 = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
export const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

export const hslToRgb = (h: number, s: number, l: number): [number, number, number] => {
  const hue = ((h % 360) + 360) % 360;
  const sat = clamp01(s);
  const lig = clamp01(l);
  const c = (1 - Math.abs(2 * lig - 1)) * sat;
  const hp = hue / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  let r1 = 0;
  let g1 = 0;
  let b1 = 0;

  if (hp >= 0 && hp < 1) {
    r1 = c;
    g1 = x;
  } else if (hp >= 1 && hp < 2) {
    r1 = x;
    g1 = c;
  } else if (hp >= 2 && hp < 3) {
    g1 = c;
    b1 = x;
  } else if (hp >= 3 && hp < 4) {
    g1 = x;
    b1 = c;
  } else if (hp >= 4 && hp < 5) {
    r1 = x;
    b1 = c;
  } else {
    r1 = c;
    b1 = x;
  }

  const m = lig - c / 2;
  return [clamp255((r1 + m) * 255), clamp255((g1 + m) * 255), clamp255((b1 + m) * 255)];
};

const minPaneSize = 8;

export const centeredRect = (W: number, H: number, scale: number, dx = 0, dy = 0): Rect => {
  const w = Math.max(minPaneSize, Math.round(W * scale));
  const h = Math.max(minPaneSize, Math.round(H * scale));
  const x = Math.round((W - w) / 2 + dx);
  const y = Math.round((H - h) / 2 + dy);
  return { x, y, w, h };
};

export const clampRect = (rect: Rect, W: number, H: number): Rect | null => {
  let { x, y, w, h } = rect;
  if (w < minPaneSize || h < minPaneSize) return null;
  if (x >= W || y >= H || x + w <= 0 || y + h <= 0) return null;

  if (x < 0) {
    w += x;
    x = 0;
  }
  if (y < 0) {
    h += y;
    y = 0;
  }
  if (x + w > W) w = W - x;
  if (y + h > H) h = H - y;
  if (w < minPaneSize || h < minPaneSize) return null;
  return { x, y, w, h };
};

export const layoutRect = (
  layout: string,
  level: number,
  frameIndex: number,
  W: number,
  H: number,
  scalePerDepth: number,
  drift: number,
): Rect | null => {
  const baseScale = Math.pow(scalePerDepth, level + 1);
  const driftPx = drift * Math.min(W, H) * (level + 1);
  const phase = frameIndex * 0.05 + level * 0.8;
  const dx = Math.cos(phase) * driftPx;
  const dy = Math.sin(phase * 1.19) * driftPx;

  if (layout === LAYOUT.CENTER_STACK) {
    return clampRect(centeredRect(W, H, baseScale, dx, dy), W, H);
  }

  if (layout === LAYOUT.PIP) {
    const pipScale = Math.max(0.14, 0.42 * baseScale);
    const w = Math.max(minPaneSize, Math.round(W * pipScale));
    const h = Math.max(minPaneSize, Math.round(H * pipScale));
    const margin = Math.round(12 + 4 * level);
    const x = Math.round(W - w - margin + dx * 0.45);
    const y = Math.round(margin + dy * 0.45);
    return clampRect({ x, y, w, h }, W, H);
  }

  const grid = layout === LAYOUT.GRID_3X3 ? 3 : 2;
  const tileW = W / grid;
  const tileH = H / grid;
  const cellIndex = (((frameIndex + level) % (grid * grid)) + grid * grid) % (grid * grid);
  const tx = cellIndex % grid;
  const ty = Math.floor(cellIndex / grid);

  const localScale = Math.max(0.35, 0.95 * baseScale + 0.15);
  const w = Math.max(minPaneSize, Math.round(tileW * localScale));
  const h = Math.max(minPaneSize, Math.round(tileH * localScale));
  const x = Math.round(tx * tileW + (tileW - w) / 2 + dx * 0.4);
  const y = Math.round(ty * tileH + (tileH - h) / 2 + dy * 0.4);
  return clampRect({ x, y, w, h }, W, H);
};

const drawPaneChrome = (
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  rect: Rect,
  accent: [number, number, number],
  depthAlpha: number,
) => {
  const { x, y, w, h } = rect;
  const [ar, ag, ab] = accent;
  const stripH = Math.max(4, Math.round(Math.min(20, h * 0.12)));
  const dotR = Math.max(1, Math.round(Math.min(3, stripH * 0.18)));

  ctx.save();
  ctx.globalAlpha = Math.max(0.15, Math.min(0.9, depthAlpha));
  ctx.fillStyle = `rgba(${Math.round(ar * 0.25)}, ${Math.round(ag * 0.28)}, ${Math.round(ab * 0.35)}, 0.8)`;
  ctx.fillRect(x, y, w, stripH);

  ctx.strokeStyle = `rgba(${Math.round(ar * 0.7)}, ${Math.round(ag * 0.75)}, ${Math.round(ab * 0.9)}, 0.95)`;
  ctx.lineWidth = 1;
  ctx.strokeRect(x + 0.5, y + 0.5, Math.max(1, w - 1), Math.max(1, h - 1));

  const dotY = y + Math.round(stripH * 0.5);
  const dotX = x + Math.round(stripH * 0.7);
  ctx.fillStyle = "rgba(245, 245, 245, 0.85)";
  ctx.beginPath();
  ctx.arc(dotX, dotY, dotR, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = `rgba(${Math.round(ar * 0.95)}, ${Math.round(ag * 0.95)}, ${Math.round(ab * 0.95)}, 0.9)`;
  ctx.beginPath();
  ctx.arc(dotX + dotR * 3, dotY, dotR, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
};

/** How worn the panes look, for a strength from 0 to 1. */
export const wearOf = (strength: number) => {
  const s = clamp01(strength);
  return {
    s,
    blockSize: 3 + Math.round(s * 11),
    quantStep: 8 + Math.round(s * 34),
    blockBlend: 0.2 + s * 0.5,
    lineDim: 1 - s * 0.18,
    shift: Math.round(s * 2),
    chromaMix: s * 0.45,
  };
};

const applyDigitalDegrade = (
  buf: Uint8ClampedArray,
  W: number,
  H: number,
  strength: number,
  frameIndex: number,
) => {
  const { s, blockSize, quantStep, blockBlend, lineDim, shift, chromaMix } = wearOf(strength);
  if (s <= 0.001) return;

  for (let by = 0; by < H; by += blockSize) {
    const yEnd = Math.min(H, by + blockSize);
    for (let bx = 0; bx < W; bx += blockSize) {
      const xEnd = Math.min(W, bx + blockSize);
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let count = 0;

      for (let y = by; y < yEnd; y += 1) {
        const row = y * W * 4;
        for (let x = bx; x < xEnd; x += 1) {
          const i = row + x * 4;
          if (buf[i + 3] === 0) continue;
          sumR += buf[i];
          sumG += buf[i + 1];
          sumB += buf[i + 2];
          count += 1;
        }
      }

      if (!count) continue;
      const noise = (((bx * 29 + by * 17 + frameIndex * 11) & 31) - 15.5) * s;
      const avgR = sumR / count;
      const avgG = sumG / count;
      const avgB = sumB / count;
      const qR = clamp255(Math.round(avgR / quantStep) * quantStep + noise);
      const qG = clamp255(Math.round(avgG / quantStep) * quantStep + noise * 0.75);
      const qB = clamp255(Math.round(avgB / quantStep) * quantStep + noise * 1.1);

      for (let y = by; y < yEnd; y += 1) {
        const row = y * W * 4;
        for (let x = bx; x < xEnd; x += 1) {
          const i = row + x * 4;
          if (buf[i + 3] === 0) continue;
          buf[i] = clamp255(buf[i] * (1 - blockBlend) + qR * blockBlend);
          buf[i + 1] = clamp255(buf[i + 1] * (1 - blockBlend) + qG * blockBlend);
          buf[i + 2] = clamp255(buf[i + 2] * (1 - blockBlend) + qB * blockBlend);
        }
      }
    }
  }

  for (let y = 0; y < H; y += 1) {
    if ((y + frameIndex) % 3 !== 0) continue;
    const row = y * W * 4;
    for (let x = 0; x < W; x += 1) {
      const i = row + x * 4;
      if (buf[i + 3] === 0) continue;
      buf[i] = clamp255(buf[i] * lineDim);
      buf[i + 1] = clamp255(buf[i + 1] * lineDim);
      buf[i + 2] = clamp255(buf[i + 2] * lineDim);
    }
  }

  if (shift < 1) return;

  const src = new Uint8ClampedArray(buf);
  for (let y = 0; y < H; y += 1) {
    const row = y * W * 4;
    for (let x = 0; x < W; x += 1) {
      const i = row + x * 4;
      if (src[i + 3] === 0) continue;

      const lx = Math.max(0, x - shift);
      const rx = Math.min(W - 1, x + shift);
      const li = row + lx * 4;
      const ri = row + rx * 4;

      const shiftedR = src[ri];
      const shiftedB = src[li + 2];
      buf[i] = clamp255(src[i] * (1 - chromaMix) + shiftedR * chromaMix);
      buf[i + 2] = clamp255(src[i + 2] * (1 - chromaMix) + shiftedB * chromaMix);
    }
  }
};

// The shaders do what applyDigitalDegrade and the mix after it do, in the same order and
// with the same rounding.
const BLOCK_FS = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D u_overlay;
uniform ivec2 u_size;
uniform int u_block;
uniform int u_quant;
uniform int u_frame;
uniform float u_strength;
out vec4 fragColor;

void main() {
  ivec2 from = ivec2(gl_FragCoord.xy) * u_block;
  ivec2 to = min(from + u_block, u_size);
  ivec3 sum = ivec3(0);
  int count = 0;
  for (int yy = 0; yy < 14; yy++) {
    if (from.y + yy >= to.y) break;
    for (int xx = 0; xx < 14; xx++) {
      if (from.x + xx >= to.x) break;
      vec4 c = texelFetch(u_overlay, ivec2(from.x + xx, u_size.y - 1 - from.y - yy), 0);
      if (c.a == 0.0) continue;
      sum += ivec3(c.rgb * 255.0 + 0.5);
      count++;
    }
  }
  if (count == 0) {
    fragColor = vec4(0.0);
    return;
  }
  float noise = (float((from.x * 29 + from.y * 17 + u_frame) & 31) - 15.5) * u_strength;
  ivec3 steps = (2 * sum + u_quant * count) / (2 * u_quant * count);
  vec3 level = vec3(steps * u_quant) + noise * vec3(1.0, 0.75, 1.1);
  fragColor = vec4(clamp(floor(level + 0.5), 0.0, 255.0) / 255.0, 1.0);
}
`;

const PANES_FS = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D u_source;
uniform sampler2D u_overlay;
uniform sampler2D u_blocks;
uniform ivec2 u_size;
uniform int u_block;
uniform int u_line;
uniform int u_shift;
uniform float u_worn;
uniform float u_blend;
uniform float u_dim;
uniform float u_chroma;
uniform float u_mix;
out vec4 fragColor;

vec3 toByte(vec3 c) { return clamp(floor(c + 0.5), 0.0, 255.0); }

vec4 pane(ivec2 p) {
  vec4 c = floor(texelFetch(u_overlay, ivec2(p.x, u_size.y - 1 - p.y), 0) * 255.0 + 0.5);
  if (u_worn < 0.5 || c.a == 0.0) return c;
  vec3 block = floor(texelFetch(u_blocks, p / u_block, 0).rgb * 255.0 + 0.5);
  c.rgb = toByte(c.rgb * (1.0 - u_blend) + block * u_blend);
  if ((p.y + u_line) % 3 == 0) c.rgb = toByte(c.rgb * u_dim);
  return c;
}

void main() {
  ivec2 p = ivec2(int(gl_FragCoord.x), u_size.y - 1 - int(gl_FragCoord.y));
  vec4 c = pane(p);
  if (u_shift > 0 && c.a > 0.0) {
    float red = pane(ivec2(min(p.x + u_shift, u_size.x - 1), p.y)).r;
    float blue = pane(ivec2(max(p.x - u_shift, 0), p.y)).b;
    c.rgb = toByte(vec3(
      c.r * (1.0 - u_chroma) + red * u_chroma,
      c.g,
      c.b * (1.0 - u_chroma) + blue * u_chroma
    ));
  }
  float opacity = c.a / 255.0 * u_mix;
  vec4 under = floor(texelFetch(u_source, ivec2(gl_FragCoord.xy), 0) * 255.0 + 0.5);
  float seen = under.a / 255.0 * (1.0 - opacity), alpha = seen + opacity;
  fragColor = vec4(toByte((under.rgb * seen + c.rgb * opacity) / max(alpha, 0.001)) / 255.0, alpha);
}
`;

let _programs: { blocks: Program; panes: Program } | null = null;

const renderPanes = (
  input: HTMLCanvasElement | OffscreenCanvas,
  overlay: HTMLCanvasElement | OffscreenCanvas,
  strength: number,
  mix: number,
  frameIndex: number,
) => {
  const context = getGLCtx();
  if (!context) return null;
  const { gl, canvas } = context;
  const { width, height } = input;
  _programs ??= {
    blocks: linkProgram(gl, BLOCK_FS, [
      "u_overlay",
      "u_size",
      "u_block",
      "u_quant",
      "u_frame",
      "u_strength",
    ]),
    panes: linkProgram(gl, PANES_FS, [
      "u_source",
      "u_overlay",
      "u_blocks",
      "u_size",
      "u_block",
      "u_line",
      "u_shift",
      "u_worn",
      "u_blend",
      "u_dim",
      "u_chroma",
      "u_mix",
    ]),
  };
  const { blocks, panes } = _programs;
  const { s, blockSize, quantStep, blockBlend, lineDim, shift, chromaMix } = wearOf(strength);
  const worn = s > 0.001;
  const bind = (unit: number, texture: WebGLTexture, location: WebGLUniformLocation | null) => {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform1i(location, unit);
  };

  const source = ensureTexture(gl, "infiniteCallWindows:source", width, height);
  uploadSourceTexture(gl, source, input);
  const over = ensureTexture(gl, "infiniteCallWindows:overlay", width, height);
  uploadSourceTexture(gl, over, overlay);
  const cols = Math.ceil(width / blockSize);
  const rows = Math.ceil(height / blockSize);
  const worked = ensureTexture(gl, "infiniteCallWindows:blocks", cols, rows);
  const vao = getQuadVAO(gl);
  if (worn) {
    const setUniforms = () => {
      const { uniforms } = blocks;
      bind(0, over.tex, uniforms.u_overlay);
      gl.uniform2i(uniforms.u_size, width, height);
      gl.uniform1i(uniforms.u_block, blockSize);
      gl.uniform1i(uniforms.u_quant, quantStep);
      gl.uniform1i(uniforms.u_frame, (frameIndex * 11) & 31);
      gl.uniform1f(uniforms.u_strength, s);
    };
    drawPass(gl, worked, cols, rows, blocks, setUniforms, vao);
  }

  resizeGLCanvas(canvas, width, height);
  const setUniforms = () => {
    const { uniforms } = panes;
    bind(0, source.tex, uniforms.u_source);
    bind(1, over.tex, uniforms.u_overlay);
    bind(2, worked.tex, uniforms.u_blocks);
    gl.uniform2i(uniforms.u_size, width, height);
    gl.uniform1i(uniforms.u_block, blockSize);
    gl.uniform1i(uniforms.u_line, frameIndex % 3);
    gl.uniform1i(uniforms.u_shift, worn ? shift : 0);
    gl.uniform1f(uniforms.u_worn, worn ? 1 : 0);
    gl.uniform1f(uniforms.u_blend, blockBlend);
    gl.uniform1f(uniforms.u_dim, lineDim);
    gl.uniform1f(uniforms.u_chroma, chromaMix);
    gl.uniform1f(uniforms.u_mix, mix);
  };
  drawPass(gl, null, width, height, panes, setUniforms, vao);
  return gl.isContextLost() ? null : readoutToCanvas(canvas, width, height);
};

export const optionTypes = {
  layout: {
    type: ENUM,
    label: "Layout",
    options: [
      { name: "Center stack", value: LAYOUT.CENTER_STACK },
      { name: "2x2 grid", value: LAYOUT.GRID_2X2 },
      { name: "3x3 grid", value: LAYOUT.GRID_3X3 },
      { name: "Picture-in-picture", value: LAYOUT.PIP },
    ],
    default: LAYOUT.CENTER_STACK,
    desc: "Choose how recursive windows are arranged across the frame",
  },
  depth: {
    type: RANGE,
    label: "Depth",
    range: [1, 12],
    step: 1,
    default: 5,
    desc: "How many recursive generations of call windows to draw",
  },
  scalePerDepth: {
    type: RANGE,
    label: "Scale per depth",
    range: [0.6, 0.98],
    step: 0.01,
    default: 0.84,
    desc: "How aggressively each deeper pane shrinks",
  },
  drift: {
    type: RANGE,
    label: "UI drift",
    range: [0, 0.08],
    step: 0.002,
    default: 0.018,
    desc: "Subtle per-depth motion offset that feels like digital window drift",
  },
  mix: {
    type: RANGE,
    label: "Mix",
    range: [0.1, 0.95],
    step: 0.05,
    default: 0.72,
    desc: "Blend amount of recursive panes over the live source",
  },
  uiChrome: {
    type: BOOL,
    label: "UI chrome",
    default: true,
    desc: "Draw subtle pane headers, borders, and status dots",
  },
  digitalDegrade: {
    type: RANGE,
    label: "Digital degrade",
    range: [0, 1],
    step: 0.05,
    default: 0.35,
    desc: "Add block quantization, chroma offset, and scanline cadence to recursive panes",
  },
  accentHue: {
    type: RANGE,
    label: "Accent hue",
    range: [0, 360],
    step: 1,
    default: 205,
    desc: "Hue used for pane chrome and UI highlights",
  },
  animSpeed: {
    type: RANGE,
    rate: true,
    range: [1, 30],
    step: 1,
    default: 15,
    desc: "How often to redraw an animated still",
  },
  animate: {
    type: ACTION,
    label: "Animate",
    toggle: true,
    action: (actions: any, inputCanvas: any, _f: any, options: any) => {
      if (actions.isAnimating()) {
        actions.stopAnimLoop();
      } else {
        actions.startAnimLoop(inputCanvas, options.animSpeed || 15);
      }
    },
    desc: "Keeps running the filter, so that it moves on a still image too",
  },
};

export const defaults = {
  layout: optionTypes.layout.default,
  depth: optionTypes.depth.default,
  scalePerDepth: optionTypes.scalePerDepth.default,
  drift: optionTypes.drift.default,
  mix: optionTypes.mix.default,
  uiChrome: optionTypes.uiChrome.default,
  digitalDegrade: optionTypes.digitalDegrade.default,
  accentHue: optionTypes.accentHue.default,
  animSpeed: optionTypes.animSpeed.default,
};

type InfiniteCallWindowsOptions = FilterOptionValues & {
  layout?: string;
  depth?: number;
  scalePerDepth?: number;
  drift?: number;
  mix?: number;
  uiChrome?: boolean;
  digitalDegrade?: number;
  accentHue?: number;
  animSpeed?: number;
  _prevOutput?: Uint8ClampedArray | null;
  _frameIndex?: number;
  _webglAcceleration?: boolean;
};

export const paneMix = (value: number | undefined) => Math.max(0.1, Math.min(0.95, value || 0.72));

// Both renderers use the same Canvas2D sampling, compositing and window chrome.
// Only the previous picture contributes to this layer. The source stays on the GPU.
export function paintPanes(
  W: number,
  H: number,
  previous: Uint8ClampedArray<ArrayBuffer>,
  options: InfiniteCallWindowsOptions,
  frameIndex: number,
) {
  const { layout, depth, scalePerDepth, drift, uiChrome, accentHue } = options;
  const prevCtx = takeReadbackContext(W, H);
  const overlayCtx = takeReadbackContext(W, H);
  if (!prevCtx || !overlayCtx) {
    releasePooledCanvas(prevCtx?.canvas);
    releasePooledCanvas(overlayCtx?.canvas);
    return null;
  }
  try {
    prevCtx.putImageData(new ImageData(previous, W, H), 0, 0);
    const accent = hslToRgb(accentHue || 0, 0.72, 0.58);
    const depthCount = Math.max(1, Math.round(depth || 1));

    for (let level = 0; level < depthCount; level += 1) {
      const rect = layoutRect(
        layout || LAYOUT.CENTER_STACK,
        level,
        frameIndex,
        W,
        H,
        Math.max(0.6, Math.min(0.98, scalePerDepth || 0.84)),
        Math.max(0, Math.min(0.08, drift || 0)),
      );
      if (!rect) continue;

      const paneAlpha = Math.max(0.08, Math.pow(0.84, level));
      overlayCtx.save();
      overlayCtx.globalAlpha = paneAlpha;
      overlayCtx.drawImage(prevCtx.canvas, rect.x, rect.y, rect.w, rect.h);
      overlayCtx.restore();

      if (uiChrome) {
        drawPaneChrome(overlayCtx, rect, accent, Math.max(0.15, paneAlpha * 0.95));
      }
    }
    return { overlayCtx, depthCount };
  } catch (error) {
    releasePooledCanvas(overlayCtx.canvas);
    throw error;
  } finally {
    releasePooledCanvas(prevCtx.canvas);
  }
}

const infiniteCallWindows = (input: any, options: InfiniteCallWindowsOptions = defaults) => {
  const { mix, digitalDegrade } = options;
  const prevOutput = options._prevOutput ?? null;
  const frameIndex = Number(options._frameIndex ?? 0);
  const { width: W, height: H } = input;

  // First frame or reset path has no previous temporal frame.
  if (!prevOutput || prevOutput.length !== W * H * 4) return cloneCanvas(input);
  const previous =
    prevOutput.buffer instanceof ArrayBuffer
      ? new Uint8ClampedArray(prevOutput.buffer, prevOutput.byteOffset, prevOutput.byteLength)
      : new Uint8ClampedArray(prevOutput);
  const layer = paintPanes(W, H, previous, options, frameIndex);
  if (!layer) return cloneCanvas(input);
  const { overlayCtx, depthCount } = layer;
  const overlay = overlayCtx.canvas;
  const mixAmount = paneMix(mix);
  try {
    const rendered =
      options._webglAcceleration !== false
        ? renderPanes(input, overlay, digitalDegrade || 0, mixAmount, frameIndex)
        : null;
    if (rendered) {
      logFilterBackend("Infinite Call Windows", "WebGL2", `depth=${depthCount}`);
      return rendered;
    }

    const output = cloneCanvas(input, false);
    const outputCtx = output.getContext("2d");
    const buf = sourcePixels(input, output);
    if (!buf || !outputCtx) {
      releasePooledCanvas(output);
      return input;
    }
    const outBuf = new Uint8ClampedArray(buf.length);
    const overlayData = overlayCtx.getImageData(0, 0, W, H);
    const overlayBuf = overlayData.data;
    applyDigitalDegrade(overlayBuf, W, H, digitalDegrade || 0, frameIndex);

    for (let i = 0; i < buf.length; i += 4) {
      const oa = (overlayBuf[i + 3] / 255) * mixAmount;
      const seen = (buf[i + 3]! / 255) * (1 - oa);
      const alpha = seen + oa;
      for (let k = 0; k < 3; k++)
        outBuf[i + k] = clamp255(
          (buf[i + k]! * seen + overlayBuf[i + k]! * oa) / Math.max(alpha, 0.001),
        );
      outBuf[i + 3] = clamp255(alpha * 255);
    }

    logFilterBackend("Infinite Call Windows", "JS", `depth=${depthCount}`);
    outputCtx.putImageData(new ImageData(outBuf, W, H), 0, 0);
    return output;
  } finally {
    releasePooledCanvas(overlay);
  }
};

export default defineFilter({
  history: { prevOutput: true },
  name: "Infinite Call Windows",
  func: infiniteCallWindows,
  optionTypes,
  options: defaults,
  defaults,
  description:
    "Recursive meeting panes with digital UI chrome, blocky compression wear, and endless self-view nesting",
  temporal: true,
  noWASM:
    "Canvas2D primitives (fillRect/strokeRect/fillText/drawImage) dominate; WASM can't replace those without re-implementing Canvas2D",
});
