import { resetWithGL } from "../gl/lifetime";
import { ACTION, BOOL, ENUM, RANGE, PALETTE } from "../constants/controlTypes";
import { defineFilter, type FilterOptionValues } from "./types";
import { nearest } from "../palettes/index";
import { cloneCanvas, getBufferIndex, logFilterBackend, logFilterWasmStatus } from "../utils/index";
import { applyPalettePassToCanvas, paletteIsIdentity } from "../palettes/backend";
import {
  einkReflectanceLevel,
  linearToSrgb,
  srgbToLinear,
} from "./consumerImagingQualityContracts";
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

const EINK_GRAYSCALE = "GRAYSCALE";
const EINK_COLOR = "COLOR";
const REFRESH_FULL = "FULL";
const REFRESH_PARTIAL = "PARTIAL";

export const optionTypes = {
  mode: {
    type: ENUM,
    options: [
      { name: "Carta (16-gray)", value: EINK_GRAYSCALE },
      { name: "Kaleido (color filter)", value: EINK_COLOR },
    ],
    default: EINK_GRAYSCALE,
    desc: "Gray ink alone, or under a printed filter that gives each dot of ink one color",
  },
  refreshMode: {
    type: ENUM,
    options: [
      { name: "Full GC16 clear", value: REFRESH_FULL },
      { name: "Partial / direct", value: REFRESH_PARTIAL },
    ],
    default: REFRESH_PARTIAL,
    desc: "Full updates flash to clear the page. Partial ones leave a trace of what was there",
  },
  fullRefreshEvery: {
    type: RANGE,
    range: [6, 240],
    step: 1,
    default: 72,
    desc: "With video input, begin a full clearing waveform every N frames",
  },
  contrast: {
    type: RANGE,
    range: [0.5, 2],
    step: 0.05,
    default: 1.2,
    desc: "Contrast applied before the display's 16-state quantizer",
  },
  paperWhite: {
    type: RANGE,
    range: [180, 255],
    step: 1,
    default: 230,
    desc: "Brightest achievable reflective-paper value",
  },
  inkBlack: {
    type: RANGE,
    range: [0, 80],
    step: 1,
    default: 62,
    desc: "How dark the black ink gets. The usual value gives a contrast of 16 to 1",
  },
  colorSaturation: {
    type: RANGE,
    range: [0, 1],
    step: 0.01,
    default: 0.55,
    desc: "How strong the printed color filter is. A strong one makes the page darker",
  },
  ghosting: {
    type: RANGE,
    range: [0, 1],
    step: 0.01,
    default: 0.25,
    desc: "How much of the last picture stays behind in partial refresh mode, until it fades",
  },
  pixelGrid: {
    type: BOOL,
    default: false,
    desc: "Show each dot of ink under its own color, instead of blending them as the eye does",
  },
  texture: {
    type: RANGE,
    range: [0, 0.3],
    step: 0.01,
    default: 0.06,
    desc: "Fixed grain of the paper",
  },
  pageRefresh: {
    type: ACTION,
    label: "Page refresh",
    desc: "Run a short full clearing waveform",
    action: (actions: any, inputCanvas: any) => {
      actions.triggerBurst(inputCanvas, 10, 4);
    },
  },
  refreshRate: {
    type: RANGE,
    range: [1, 8],
    step: 1,
    default: 2,
    desc: "Animated update cadence in frames per second",
  },
  animate: {
    type: ACTION,
    label: "Animate",
    toggle: true,
    desc: "Start or stop the update-waveform preview",
    action: (actions: any, inputCanvas: any, _filterFunc: any, options: any) => {
      if (actions.isAnimating()) actions.stopAnimLoop();
      else actions.startAnimLoop(inputCanvas, options.refreshRate || 2);
    },
  },
  palette: {
    type: PALETTE,
    default: nearest,
    desc: "Optional palette mapping applied after the display and refresh simulation",
  },
};

export const defaults = {
  mode: optionTypes.mode.default,
  refreshMode: optionTypes.refreshMode.default,
  fullRefreshEvery: optionTypes.fullRefreshEvery.default,
  contrast: optionTypes.contrast.default,
  paperWhite: optionTypes.paperWhite.default,
  inkBlack: optionTypes.inkBlack.default,
  colorSaturation: optionTypes.colorSaturation.default,
  ghosting: optionTypes.ghosting.default,
  pixelGrid: optionTypes.pixelGrid.default,
  texture: optionTypes.texture.default,
  refreshRate: optionTypes.refreshRate.default,
  palette: { ...optionTypes.palette.default, options: { levels: 256 } },
};

type EinkPalette = { options?: FilterOptionValues } & Record<string, unknown>;
type EinkOptions = FilterOptionValues & {
  mode?: string;
  refreshMode?: string;
  fullRefreshEvery?: number;
  contrast?: number;
  paperWhite?: number;
  inkBlack?: number;
  colorSaturation?: number;
  ghosting?: number;
  pixelGrid?: boolean;
  texture?: number;
  refreshRate?: number;
  palette?: EinkPalette;
  _prevOutput?: Uint8ClampedArray | null;
  _prevInput?: Uint8ClampedArray | null;
  _frameIndex?: number;
  _isAnimating?: boolean;
  _hasVideoInput?: boolean;
  _webglAcceleration?: boolean;
};

const finite = (value: unknown, fallback: number): number =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;
const clamp = (value: number, low: number, high: number): number =>
  Math.max(low, Math.min(high, value));
const clamp01 = (value: number): number => clamp(value, 0, 1);

const paperNoise = (x: number, y: number): number => {
  let hash = (Math.imul(x >>> 0, 374761393) + Math.imul(y >>> 0, 668265263) + 2246822519) >>> 0;
  hash = Math.imul((hash ^ (hash >>> 13)) >>> 0, 1274126177) >>> 0;
  hash = (hash ^ (hash >>> 16)) >>> 0;
  return (hash & 0x00ffffff) / 16777215;
};

/** The red, green or blue content of a dot of ink, as one of 16 grays. */
const inkLevel = (
  source: Uint8ClampedArray,
  index: number,
  channel: number,
  contrast: number,
  black: number,
  white: number,
): number => {
  const value =
    channel < 0
      ? source[index] * 0.2126 + source[index + 1] * 0.7152 + source[index + 2] * 0.0722
      : source[index + channel];
  return einkReflectanceLevel(0.5 + (value / 255 - 0.5) * contrast, black, white);
};

// Dots of ink lie under diagonal stripes of red, green and blue. The filter only
// takes light away, and light through the wrong color makes the picture pale.
// In this cross each color has a third of the weight, so gray stays gray.
const CROSS = [
  [0, 0, 1 / 3],
  [-1, 0, 1 / 6],
  [1, 0, 1 / 6],
  [0, -1, 1 / 6],
  [0, 1, 1 / 6],
] as const;

const paperColor = (
  source: Uint8ClampedArray,
  x: number,
  y: number,
  width: number,
  height: number,
  settings: {
    isColor: boolean;
    pixelGrid: boolean;
    contrast: number;
    inkBlack: number;
    paperWhite: number;
    colorSaturation: number;
    texture: number;
  },
): [number, number, number] => {
  const { isColor, pixelGrid, contrast, inkBlack, paperWhite, colorSaturation, texture } = settings;
  const grain = (paperNoise(x, y) - 0.5) * texture;
  const levelAt = (px: number, py: number, channel: number) => {
    const at = getBufferIndex(clamp(px, 0, width - 1), clamp(py, 0, height - 1), width);
    return inkLevel(source, at, channel, contrast, inkBlack, paperWhite);
  };
  if (!isColor) {
    const level = clamp01(levelAt(x, y, -1) + grain);
    return [level, level, level];
  }
  const light: [number, number, number] = [0, 0, 0];
  for (const [dx, dy, weight] of pixelGrid ? ([[0, 0, 1]] as const) : CROSS) {
    const pick = (x + dx + y + dy + 3) % 3;
    const ink = srgbToLinear(levelAt(x + dx, y + dy, pick)) * weight;
    for (let c = 0; c < 3; c += 1) light[c] += c === pick ? ink : ink * (1 - colorSaturation);
  }
  return light.map((v) => clamp01(linearToSrgb(v) + grain)) as [number, number, number];
};

const traceKept = (target: number, previous: number, ghosting: number): number => {
  const transition = clamp01((Math.abs(target - previous) - 0.01) / 0.24);
  return clamp01(ghosting * transition * (target > previous ? 1.15 : 0.85));
};

/**
 * What a partial update leaves on the page. Only dots that change are driven, so
 * an older trace stays where it is. It fades here, as nothing clears the page.
 */
const partialResidual = (
  target: number,
  before: number,
  shown: number,
  ghosting: number,
): number => {
  const cap = 0.3 * ghosting;
  const old = clamp(shown - before, -cap, cap);
  const kept = Math.sign(old) * Math.max(0, Math.abs(old) * 0.95 - 1 / 255);
  return clamp01(target + (before - target) * traceKept(target, before, ghosting) + kept);
};

const EINK_FS = `#version 300 es
precision highp float;
precision highp int;
precision highp usampler2D;
in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_source;
uniform sampler2D u_prev;
uniform sampler2D u_before;
uniform vec2 u_res;
uniform int u_hasPrev;
uniform int u_hasBefore;
uniform int u_isColor;
uniform float u_contrast;
uniform float u_inkBlack;
uniform float u_paperWhite;
uniform float u_colorSaturation;
uniform float u_texture;
uniform int u_pixelGrid;
uniform int u_phase;
uniform int u_isFullRefresh;
uniform int u_isAnimLoop;
uniform float u_ghosting;
uniform int u_refreshIsPartial;

float paperNoise(float x, float y) {
  uint hash = uint(x) * 374761393u + uint(y) * 668265263u + 2246822519u;
  hash = (hash ^ (hash >> 13u)) * 1274126177u;
  hash ^= hash >> 16u;
  return float(hash & 0x00ffffffu) / 16777215.0;
}

float quantize16(float value) {
  return floor(clamp(value, 0.0, 1.0) * 15.0 + 0.5) / 15.0;
}

float inkLevel(vec3 color, int channel) {
  float value = channel == 0 ? color.r : channel == 1 ? color.g : channel == 2 ? color.b
    : dot(color, vec3(0.2126, 0.7152, 0.0722));
  return u_inkBlack + quantize16(0.5 + (value - 0.5) * u_contrast) * (u_paperWhite - u_inkBlack);
}

float toLight(float v) { return v <= 0.04045 ? v / 12.92 : pow((v + 0.055) / 1.055, 2.4); }
float toByte(float v) { return v <= 0.0031308 ? v * 12.92 : 1.055 * pow(v, 1.0 / 2.4) - 0.055; }

vec3 pageAt(sampler2D page, vec2 at) {
  vec2 p = clamp(at, vec2(0.0), u_res - 1.0);
  return texture(page, vec2((p.x + 0.5) / u_res.x, 1.0 - (p.y + 0.5) / u_res.y)).rgb;
}

// Dots of ink lie under diagonal stripes of red, green and blue. The filter only
// takes light away, and light through the wrong color makes the picture pale.
vec3 dotLight(sampler2D page, vec2 at) {
  int pick = int(mod(at.x + at.y + 3.0, 3.0));
  vec3 tint = vec3(1.0 - u_colorSaturation);
  tint[pick] = 1.0;
  return toLight(inkLevel(pageAt(page, at), pick)) * tint;
}

vec3 paperColor(sampler2D page, vec2 at, float grain) {
  if (u_isColor == 0) return vec3(clamp(inkLevel(pageAt(page, at), -1) + grain, 0.0, 1.0));
  vec3 light = dotLight(page, at);
  // In this cross each color has a third of the weight, so gray stays gray.
  if (u_pixelGrid == 0) {
    light = light / 3.0 + (dotLight(page, at + vec2(1.0, 0.0)) + dotLight(page, at - vec2(1.0, 0.0))
      + dotLight(page, at + vec2(0.0, 1.0)) + dotLight(page, at - vec2(0.0, 1.0))) / 6.0;
  }
  return clamp(vec3(toByte(light.r), toByte(light.g), toByte(light.b)) + grain, 0.0, 1.0);
}

// Only dots that change are driven, so an older trace stays where it is. It fades
// here, as nothing clears the page.
vec3 residual(vec3 target, vec3 before, vec3 shown) {
  vec3 transition = clamp((abs(target - before) - 0.01) / 0.24, 0.0, 1.0);
  vec3 direction = mix(vec3(0.85), vec3(1.15), step(before + 0.00001, target));
  vec3 keep = clamp(u_ghosting * transition * direction, 0.0, 1.0);
  vec3 old = clamp(shown - before, -0.3 * u_ghosting, 0.3 * u_ghosting);
  vec3 kept = sign(old) * max(vec3(0.0), abs(old) * 0.95 - 1.0 / 255.0);
  return clamp(target + (before - target) * keep + kept, 0.0, 1.0);
}

void main() {
  float x = floor(v_uv.x * u_res.x);
  float y = u_res.y - 1.0 - floor(v_uv.y * u_res.y);
  vec2 pixelUv = vec2((x + 0.5) / u_res.x, 1.0 - (y + 0.5) / u_res.y);
  vec4 sourcePixel = texture(u_source, pixelUv);

  if (u_isFullRefresh == 1 && u_isAnimLoop == 1 && u_phase < 2) {
    float drive = u_phase == 0 ? u_paperWhite : u_inkBlack;
    fragColor = vec4(vec3(drive), sourcePixel.a);
    return;
  }

  float grain = (paperNoise(x, y) - 0.5) * u_texture;
  vec3 target = paperColor(u_source, vec2(x, y), grain);

  if (u_refreshIsPartial == 1 && u_hasPrev == 1 && u_ghosting > 0.0) {
    vec3 previous = texture(u_prev, pixelUv).rgb;
    if (u_isColor == 0) previous = vec3(dot(previous, vec3(0.2126, 0.7152, 0.0722)));
    vec3 before = u_hasBefore == 1 ? paperColor(u_before, vec2(x, y), grain) : previous;
    target = residual(target, before, previous);
  }
  fragColor = vec4(clamp(target, 0.0, 1.0), sourcePixel.a);
}
`;

type Cache = {
  eink: Program;
  shown: PageTexture;
  before: PageTexture;
};
type PageTexture = {
  texture: WebGLTexture | null;
  buffer: Uint8ClampedArray | null;
  w: number;
  h: number;
};
const emptyPage = (): PageTexture => ({ texture: null, buffer: null, w: 0, h: 0 });
let cacheValue: Cache | null = null;

const initCache = (gl: WebGL2RenderingContext): Cache => {
  if (cacheValue) return cacheValue;
  cacheValue = {
    eink: linkProgram(gl, EINK_FS, [
      "u_source",
      "u_prev",
      "u_before",
      "u_res",
      "u_hasPrev",
      "u_hasBefore",
      "u_isColor",
      "u_contrast",
      "u_inkBlack",
      "u_paperWhite",
      "u_colorSaturation",
      "u_texture",
      "u_pixelGrid",
      "u_phase",
      "u_isFullRefresh",
      "u_isAnimLoop",
      "u_ghosting",
      "u_refreshIsPartial",
    ] as const),
    shown: emptyPage(),
    before: emptyPage(),
  };
  return cacheValue;
};

const ensurePage = (
  gl: WebGL2RenderingContext,
  page: PageTexture,
  width: number,
  height: number,
) => {
  if (page.texture && page.w === width && page.h === height) return page.texture;
  if (page.texture) gl.deleteTexture(page.texture);
  page.texture = null;
  const texture = gl.createTexture();
  if (!texture) return null;
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  Object.assign(page, { texture, buffer: null, w: width, h: height });
  return texture;
};

const uploadPage = (
  gl: WebGL2RenderingContext,
  page: PageTexture,
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
) => {
  if (!page.buffer || page.buffer.length !== pixels.length)
    page.buffer = new Uint8ClampedArray(pixels.length);
  page.buffer.set(pixels);
  gl.bindTexture(gl.TEXTURE_2D, page.texture);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, page.buffer);
};

export function einkSettings(options: EinkOptions) {
  const mode = options.mode === EINK_COLOR ? EINK_COLOR : EINK_GRAYSCALE;
  const refreshMode = options.refreshMode === REFRESH_FULL ? REFRESH_FULL : REFRESH_PARTIAL;
  const contrast = clamp(finite(options.contrast, defaults.contrast), 0.5, 2);
  const rawBlack = clamp(finite(options.inkBlack, defaults.inkBlack), 0, 80) / 255;
  const rawWhite = clamp(finite(options.paperWhite, defaults.paperWhite), 180, 255) / 255;
  const inkBlack = Math.min(rawBlack, rawWhite - 1 / 255);
  const paperWhite = Math.max(rawWhite, inkBlack + 1 / 255);
  const colorSaturation = clamp01(finite(options.colorSaturation, defaults.colorSaturation));
  const ghosting = clamp01(finite(options.ghosting, defaults.ghosting));
  const texture = clamp(finite(options.texture, defaults.texture), 0, 0.3);
  const fullRefreshEvery = clamp(
    Math.round(finite(options.fullRefreshEvery, defaults.fullRefreshEvery)),
    6,
    240,
  );
  const pixelGrid = options.pixelGrid === true;
  const palette = options.palette ?? defaults.palette;
  const prevOutput = options._prevOutput ?? null;
  const prevInput = options._prevInput ?? null;
  const frameIndex = Math.max(0, Math.floor(finite(options._frameIndex, 0)));
  const isAnimLoop = Boolean(options._isAnimating);
  const hasVideoInput = Boolean(options._hasVideoInput);
  const isColor = mode === EINK_COLOR;
  const isFullRefresh = refreshMode === REFRESH_FULL;
  let phase = 2;
  if (isAnimLoop && isFullRefresh) {
    phase = hasVideoInput
      ? frameIndex % fullRefreshEvery < 2
        ? frameIndex % fullRefreshEvery
        : 2
      : frameIndex % 4;
  }

  return {
    mode,
    refreshMode,
    contrast,
    inkBlack,
    paperWhite,
    colorSaturation,
    ghosting,
    texture,
    pixelGrid,
    palette,
    prevOutput,
    prevInput,
    isColor,
    isFullRefresh,
    isAnimLoop,
    phase,
  };
}
const eink = (input: HTMLCanvasElement, options: EinkOptions = defaults) => {
  const {
    mode,
    refreshMode,
    contrast,
    inkBlack,
    paperWhite,
    colorSaturation,
    ghosting,
    texture,
    pixelGrid,
    palette,
    prevOutput,
    prevInput,
    isColor,
    isFullRefresh,
    isAnimLoop,
    phase,
  } = einkSettings(options);
  const { width, height } = input;
  if (glAvailable() && options._webglAcceleration !== false) {
    const context = getGLCtx();
    if (context) {
      const { gl, canvas } = context;
      const cache = initCache(gl);
      const vao = getQuadVAO(gl);
      resizeGLCanvas(canvas, width, height);
      const sourceTex = ensureTexture(gl, "eink:source", width, height);
      uploadSourceTexture(gl, sourceTex, input);
      const size = width * height * 4;
      const shown = ensurePage(gl, cache.shown, width, height);
      const before = ensurePage(gl, cache.before, width, height);
      const hasPrev = Boolean(prevOutput && prevOutput.length === size && shown);
      const hasBefore = Boolean(hasPrev && prevInput && prevInput.length === size && before);
      if (hasPrev && prevOutput) uploadPage(gl, cache.shown, prevOutput, width, height);
      if (hasBefore && prevInput) uploadPage(gl, cache.before, prevInput, width, height);

      drawPass(
        gl,
        null,
        width,
        height,
        cache.eink,
        () => {
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, sourceTex.tex);
          gl.uniform1i(cache.eink.uniforms.u_source, 0);
          gl.activeTexture(gl.TEXTURE1);
          gl.bindTexture(gl.TEXTURE_2D, shown);
          gl.uniform1i(cache.eink.uniforms.u_prev, 1);
          gl.activeTexture(gl.TEXTURE2);
          gl.bindTexture(gl.TEXTURE_2D, before);
          gl.uniform1i(cache.eink.uniforms.u_before, 2);
          gl.uniform2f(cache.eink.uniforms.u_res, width, height);
          gl.uniform1i(cache.eink.uniforms.u_hasPrev, hasPrev ? 1 : 0);
          gl.uniform1i(cache.eink.uniforms.u_hasBefore, hasBefore ? 1 : 0);
          gl.uniform1i(cache.eink.uniforms.u_isColor, isColor ? 1 : 0);
          gl.uniform1f(cache.eink.uniforms.u_contrast, contrast);
          gl.uniform1f(cache.eink.uniforms.u_inkBlack, inkBlack);
          gl.uniform1f(cache.eink.uniforms.u_paperWhite, paperWhite);
          gl.uniform1f(cache.eink.uniforms.u_colorSaturation, colorSaturation);
          gl.uniform1f(cache.eink.uniforms.u_texture, texture);
          gl.uniform1i(cache.eink.uniforms.u_pixelGrid, pixelGrid ? 1 : 0);
          gl.uniform1i(cache.eink.uniforms.u_phase, phase);
          gl.uniform1i(cache.eink.uniforms.u_isFullRefresh, isFullRefresh ? 1 : 0);
          gl.uniform1i(cache.eink.uniforms.u_isAnimLoop, isAnimLoop ? 1 : 0);
          gl.uniform1f(cache.eink.uniforms.u_ghosting, ghosting);
          gl.uniform1i(
            cache.eink.uniforms.u_refreshIsPartial,
            refreshMode === REFRESH_PARTIAL ? 1 : 0,
          );
        },
        vao,
      );

      const rendered = readoutToCanvas(canvas, width, height);
      if (rendered) {
        const identity = paletteIsIdentity(palette);
        const output = identity
          ? rendered
          : applyPalettePassToCanvas(rendered, width, height, palette);
        if (output) {
          logFilterBackend(
            "E-ink",
            "WebGL2",
            `${mode} ${refreshMode} phase=${phase}${identity ? "" : "+palettePass"}`,
          );
          return output;
        }
      }
    }
  }

  logFilterWasmStatus("E-ink", false, "fallback JS");
  const output = cloneCanvas(input, false);
  const inputContext = input.getContext("2d");
  const outputContext = output.getContext("2d");
  if (!inputContext || !outputContext) return input;
  const source = inputContext.getImageData(0, 0, width, height).data;
  const result = new Uint8ClampedArray(source.length);
  const hasPrev = Boolean(
    refreshMode === REFRESH_PARTIAL &&
    ghosting > 0 &&
    prevOutput &&
    prevOutput.length === result.length,
  );
  const settings = {
    isColor,
    pixelGrid,
    contrast,
    inkBlack,
    paperWhite,
    colorSaturation,
    texture,
  };

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = getBufferIndex(x, y, width);
      result[index + 3] = source[index + 3];
      if (isFullRefresh && isAnimLoop && phase < 2) {
        const drive = (phase === 0 ? paperWhite : inkBlack) * 255;
        result[index] = drive;
        result[index + 1] = drive;
        result[index + 2] = drive;
        continue;
      }

      const target = paperColor(source, x, y, width, height, settings);
      const shown = [0, 1, 2].map((c) => (hasPrev ? prevOutput![index + c] / 255 : 0));
      if (!isColor) shown.fill(shown[0] * 0.2126 + shown[1] * 0.7152 + shown[2] * 0.0722);
      const before =
        hasPrev && prevInput?.length === result.length
          ? paperColor(prevInput, x, y, width, height, settings)
          : shown;
      for (let channel = 0; channel < 3; channel += 1) {
        const value = hasPrev
          ? partialResidual(target[channel], before[channel], shown[channel], ghosting)
          : target[channel];
        result[index + channel] = value * 255;
      }
    }
  }

  outputContext.putImageData(new ImageData(result, width, height), 0, 0);
  if (paletteIsIdentity(palette)) return output;
  return applyPalettePassToCanvas(output, width, height, palette) ?? output;
};

export default defineFilter({
  history: { prevOutput: true, prevInput: true },
  usesHistory: (options) =>
    options.refreshMode !== REFRESH_FULL && Number(options.ghosting ?? defaults.ghosting) > 0,
  name: "E-ink",
  func: eink,
  options: defaults,
  optionTypes,
  defaults,
  description:
    "Paper-like reader screen with 16 grays of ink, a printed color filter, page flashes and traces of the last page",
  temporal: true,
});

resetWithGL(() => {
  cacheValue = null;
});
