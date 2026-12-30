import { ACTION, RANGE, BOOL, PALETTE } from "../constants/controlTypes";
import { nearest } from "../palettes/index";
import { defineFilter } from "./types";
import {
  cloneCanvas,
  fillBufferPixel,
  getBufferIndex,
  logFilterBackend,
  logFilterWasmStatus,
} from "../utils/index";
import {
  applyPalettePassToCanvas,
  applyPaletteToBuffer,
  paletteIsIdentity,
} from "../palettes/backend";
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
import {
  ultrasoundBoundaryEcho,
  ultrasoundDepthLoss,
  ultrasoundDisplayLevel,
  ultrasoundTissueEcho,
} from "./imagingSimulationContracts";
import {
  normalizeBooleanOption,
  normalizePaletteOption,
  normalizeRangeOption,
} from "../utils/filterOptions";

export const optionTypes = {
  fanAngle: {
    type: RANGE,
    range: [30, 150],
    step: 1,
    default: 70,
    desc: "How wide the probe looks. Curved ones for the abdomen see about 70 degrees.",
  },
  speckle: {
    type: RANGE,
    range: [0, 1],
    step: 0.01,
    default: 0.8,
    desc: "Grain where many small echoes meet. At 1 it is as strong as in an unprocessed scan.",
  },
  shadow: {
    type: RANGE,
    range: [0, 1],
    step: 0.05,
    default: 0.4,
    desc: "How much bright things, like bone, darken what lies behind them",
  },
  brightness: {
    type: RANGE,
    range: [0, 3],
    step: 0.05,
    default: 2.5,
    desc: "Gain of the receiver",
  },
  amber: { type: BOOL, default: false, desc: "Tints the gray picture, as some displays can" },
  scanLines: { type: BOOL, default: false, desc: "Shows the single beams as faint lines" },
  markers: { type: BOOL, default: false, desc: "Show illustrative measurement crosses" },
  animSpeed: {
    type: RANGE,
    rate: true,
    range: [1, 30],
    step: 1,
    default: 12,
    desc: "How often the noise of the receiver changes, in frames per second",
  },
  animate: {
    type: ACTION,
    label: "Animate",
    toggle: true,
    desc: "Starts or stops the noise of the receiver",
    action: (actions: any, inputCanvas: any, _filterFunc: any, options: any) => {
      if (actions.isAnimating()) {
        actions.stopAnimLoop();
      } else {
        actions.startAnimLoop(inputCanvas, options.animSpeed || 12);
      }
    },
  },
  palette: {
    type: PALETTE,
    default: nearest,
    desc: "Optional palette mapping after B-mode display compression",
  },
};

export const defaults = {
  fanAngle: optionTypes.fanAngle.default,
  speckle: optionTypes.speckle.default,
  brightness: optionTypes.brightness.default,
  shadow: optionTypes.shadow.default,
  amber: optionTypes.amber.default,
  scanLines: optionTypes.scanLines.default,
  markers: optionTypes.markers.default,
  animSpeed: optionTypes.animSpeed.default,
  palette: { ...optionTypes.palette.default, options: { levels: 256 } },
};

type UltrasoundOptions = Partial<typeof defaults> & {
  _frameIndex?: number;
  _webglAcceleration?: boolean;
  _wasmAcceleration?: boolean;
};

const hash01 = (x: number, y: number, seed: number): number => {
  const value = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453;
  return value - Math.floor(value);
};

const valueNoise = (x: number, y: number, seed: number): number => {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const top = hash01(x0, y0, seed) * (1 - sx) + hash01(x0 + 1, y0, seed) * sx;
  const bottom = hash01(x0, y0 + 1, seed) * (1 - sx) + hash01(x0 + 1, y0 + 1, seed) * sx;
  return top * (1 - sy) + bottom * sy;
};

/** The strength of the sum of many echoes with random phase, 1 on average in power. */
const speckleAt = (x: number, y: number): number => {
  const cellX = Math.floor(x);
  const cellY = Math.floor(y);
  let re = 0;
  let im = 0;
  let power = 0;
  for (let j = -1; j <= 1; j++)
    for (let i = -1; i <= 1; i++) {
      const w = Math.exp(-2.5 * ((i + 0.5 - x + cellX) ** 2 + (j + 0.5 - y + cellY) ** 2));
      const u = Math.max(1e-6, hash01(cellX + i, cellY + j, 1));
      const phase = 2 * Math.PI * hash01(cellX + i, cellY + j, 2);
      const strength = w * Math.sqrt(-2 * Math.log(u));
      re += strength * Math.cos(phase);
      im += strength * Math.sin(phase);
      power += w * w;
    }
  return Math.sqrt((re * re + im * im) / (2 * power));
};

export const US_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_source;
uniform vec2  u_res;
uniform float u_halfAngleRad;
uniform float u_speckle;
uniform float u_brightness;
uniform int   u_scanLines;
uniform int   u_numBeams;
uniform float u_minRadius;
uniform float u_maxRadius;
uniform float u_seed;
uniform float u_apexY;
uniform float u_shadow;
uniform int u_amber;
uniform vec2  u_markers[3];
uniform float u_markerSize;
uniform int u_showMarkers;

float hash2(vec2 p) {
  p = fract(p * vec2(443.897, 441.423));
  p += dot(p, p.yx + 19.19);
  return fract((p.x + p.y) * p.x);
}

float valueNoise(vec2 p, float seed) {
  vec2 cell = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  // Round the nonnegative seed offset before adding the cell coordinate.
  // A fused multiply-add at this point changes the speckle field.
  vec2 offset = vec2(seed, max(0.0, seed * 0.37));
  float a = hash2(cell + offset);
  float b = hash2(cell + vec2(1.0, 0.0) + offset);
  float c = hash2(cell + vec2(0.0, 1.0) + offset);
  float d = hash2(cell + vec2(1.0, 1.0) + offset);
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float lum(vec3 c) { return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b; }

// Many scatterers answer at once with random phase. Their sum over one
// resolution cell is what makes speckle: its strength follows a Rayleigh curve.
float speckleAt(vec2 at) {
  vec2 cell = floor(at);
  vec2 f = at - cell;
  vec2 sum = vec2(0.0);
  float power = 0.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 q = vec2(float(i), float(j));
      vec2 d = q + 0.5 - f;
      float w = exp(-2.5 * dot(d, d));
      vec2 id = cell + q + 7.0;
      float strength = sqrt(-2.0 * log(max(1e-6, hash2(id))));
      float phase = 6.2831853 * hash2(id + vec2(53.0, 17.0));
      sum += w * strength * vec2(cos(phase), sin(phase));
      power += w * w;
    }
  }
  return length(sum) / sqrt(2.0 * power);
}

float sourceLuma(vec2 sourcePx) {
  // Whole pixels only. Between two, hidden color of a clear one would show.
  vec2 bounded = clamp(floor(sourcePx + 0.5), vec2(0.0), u_res - vec2(1.0));
  vec2 uv = vec2((bounded.x + 0.5) / u_res.x, 1.0 - (bounded.y + 0.5) / u_res.y);
  vec4 sampleValue = texture(u_source, uv);
  return lum(sampleValue.rgb) * sampleValue.a;
}

void main() {
  vec2 px = v_uv * u_res;
  float x = floor(px.x);
  float y = u_res.y - 1.0 - floor(px.y);

  float outputAlpha = texture(u_source, v_uv).a;

  if (u_showMarkers == 1) {
    for (int m = 0; m < 3; m++) {
      vec2 mp = u_markers[m];
      vec2 md = mp - vec2(u_res.x * 0.5, u_apexY);
      float mAngle = atan(abs(md.x), md.y);
      if (mAngle <= u_halfAngleRad &&
          ((abs(x - mp.x) <= u_markerSize && abs(y - mp.y) < 0.5) ||
           (abs(y - mp.y) <= u_markerSize && abs(x - mp.x) < 0.5))) {
        fragColor = vec4(220.0/255.0, 220.0/255.0, 100.0/255.0, outputAlpha);
        return;
      }
    }
  }

  // The beams leave the curved face of the probe at right angles. The scan
  // converter puts each echo back where it came from, so shapes stay true.
  float dx = x - u_res.x * 0.5;
  float dy = y - u_apexY;
  float dist = sqrt(dx * dx + dy * dy);
  float angle = atan(dx, dy);

  if (abs(angle) > u_halfAngleRad || dist < u_minRadius || dist > u_maxRadius) {
    fragColor = vec4(0.0, 0.0, 0.0, outputAlpha);
    return;
  }

  float beamF = (angle + u_halfAngleRad) / (2.0 * u_halfAngleRad) * (float(u_numBeams) - 1.0);
  float depthT = clamp((dist - u_minRadius) / max(1.0, u_maxRadius - u_minRadius), 0.0, 1.0);
  vec2 here = vec2(x, y);
  vec2 way = vec2(dx, dy) / dist;
  float tissue = sourceLuma(here);

  // An even boundary returns to the probe only what it faces.
  vec2 slope = vec2(0.0);
  for (int k = 1; k <= 2; k++) {
    float reach = float(k);
    slope.x += sourceLuma(here + vec2(reach, 0.0)) - sourceLuma(here - vec2(reach, 0.0));
    slope.y += sourceLuma(here + vec2(0.0, reach)) - sourceLuma(here - vec2(0.0, reach));
  }
  slope *= 0.5;
  float facing = abs(dot(slope, way));
  // The noise of a photograph is not a boundary.
  float mirror = max(0.0, facing * facing / max(length(slope), 1e-4) - 0.015);

  // What reflects much leaves less sound for the places behind it.
  float blocked = 0.0;
  if (u_shadow > 0.0) {
    for (int k = 0; k < 16; k++) {
      float back = (float(k) + 0.5) / 16.0 * (dist - u_minRadius);
      float strong = sourceLuma(here - way * back);
      blocked += strong * strong * strong;
    }
    blocked *= depthT / 16.0;
  }

  // Bright tissue is 30 dB stronger than dark, on a 60 dB display. Time gain
  // evens out the depth, all but the last of it.
  float lossDb = 8.0 * depthT + 48.0 * u_shadow * blocked;
  float echo = pow(10.0, (-45.0 + 30.0 * tissue - lossDb) / 20.0);
  // The cell of one beam is as wide as the beam, which spreads with depth.
  float cellF = beamF * 0.66;
  float grain = mix(1.0, speckleAt(vec2(cellF, depthT * 170.0)), u_speckle);
  echo = echo * grain + mirror * pow(10.0, -lossDb / 20.0);
  // The same gain lifts the noise of the receiver, most where it is highest.
  float noise = pow(10.0, (-66.0 + 14.0 * depthT) / 20.0)
    * sqrt(-2.0 * log(max(1e-6, 1.0 - valueNoise(vec2(cellF * 2.0, depthT * 340.0), u_seed))));
  echo = sqrt(echo * echo + noise * noise * u_speckle) * u_brightness * 0.4;

  if (u_scanLines == 1) {
    float beamDist = abs(beamF - floor(beamF + 0.5));
    echo *= 1.0 + 0.12 * exp(-beamDist * beamDist * 120.0);
  }
  float L = clamp(1.0 + log(max(echo, 1e-6)) / 6.9077553, 0.0, 1.0);

  float amberMix = L * L;
  vec3 rgb = u_amber == 0 ? vec3(L) : vec3(
    L * (200.0 + 55.0 * amberMix),
    L * (180.0 + 40.0 * amberMix),
    L * (120.0 - 40.0 * amberMix)
  ) / 255.0;
  fragColor = vec4(clamp(rgb, 0.0, 1.0), outputAlpha);
}
`;

type Cache = { us: Program };
let _cache: Cache | null = null;
const initCache = (gl: WebGL2RenderingContext): Cache => {
  if (_cache) return _cache;
  _cache = {
    us: linkProgram(gl, US_FS, [
      "u_source",
      "u_res",
      "u_halfAngleRad",
      "u_speckle",
      "u_brightness",
      "u_scanLines",
      "u_numBeams",
      "u_minRadius",
      "u_maxRadius",
      "u_seed",
      "u_apexY",
      "u_shadow",
      "u_amber",
      "u_markers",
      "u_markerSize",
      "u_showMarkers",
    ] as const),
  };
  return _cache;
};

export const resolveUltrasound = (options: UltrasoundOptions, W: number, H: number) => {
  const supplied = { ...defaults, ...options };
  const resolved = {
    ...supplied,
    fanAngle: normalizeRangeOption(supplied.fanAngle, defaults.fanAngle, 30, 150),
    speckle: normalizeRangeOption(supplied.speckle, defaults.speckle, 0, 1),
    brightness: normalizeRangeOption(supplied.brightness, defaults.brightness, 0, 3),
    shadow: normalizeRangeOption(supplied.shadow, defaults.shadow, 0, 1),
    amber: normalizeBooleanOption(supplied.amber, defaults.amber),
    scanLines: normalizeBooleanOption(supplied.scanLines, defaults.scanLines),
    markers: normalizeBooleanOption(supplied.markers, defaults.markers),
    animSpeed: normalizeRangeOption(supplied.animSpeed, defaults.animSpeed, 1, 30, true),
    palette: normalizePaletteOption(supplied.palette, defaults.palette),
  };
  const { fanAngle, speckle, brightness, shadow, amber, scanLines, palette } = resolved;
  const showMarkers = resolved.markers;

  const frameIndex = resolved._frameIndex || 0;
  const halfAngleRad = ((fanAngle / 2) * Math.PI) / 180;
  // A curved abdominal probe has a radius of 50 mm and looks some 150 mm deep.
  // Fit the whole sector into the picture.
  const face = 0.25;
  const maxRenderedRadius = Math.min(
    (H * 0.96) / (1 - face * Math.cos(halfAngleRad)),
    (W * 0.98) / (2 * Math.sin(Math.min(halfAngleRad, Math.PI / 2))),
  );
  const minRadius = maxRenderedRadius * face;
  const apexY = H * 0.02 - minRadius * Math.cos(halfAngleRad);
  const numBeams = 128;
  const markerSize = Math.max(3, Math.floor(Math.min(W, H) * 0.015));
  const markers = [
    [Math.floor(W * 0.35), Math.floor(H * 0.4)],
    [Math.floor(W * 0.65), Math.floor(H * 0.4)],
    [Math.floor(W * 0.5), Math.floor(H * 0.7)],
  ];

  return {
    resolved,
    fanAngle,
    speckle,
    brightness,
    shadow,
    amber,
    scanLines,
    showMarkers,
    palette,
    frameIndex,
    halfAngleRad,
    apexY,
    minRadius,
    maxRenderedRadius,
    numBeams,
    markerSize,
    markers,
  };
};
const ultrasound = (input: any, options: UltrasoundOptions = defaults) => {
  const W = input.width,
    H = input.height;
  const {
    resolved,
    fanAngle,
    speckle,
    brightness,
    shadow,
    amber,
    scanLines,
    showMarkers,
    palette,
    frameIndex,
    halfAngleRad,
    apexY,
    minRadius,
    maxRenderedRadius,
    numBeams,
    markerSize,
    markers,
  } = resolveUltrasound(options, W, H);
  if (glAvailable() && resolved._webglAcceleration !== false) {
    const ctx = getGLCtx();
    if (ctx) {
      const { gl, canvas } = ctx;
      const cache = initCache(gl);
      const vao = getQuadVAO(gl);
      resizeGLCanvas(canvas, W, H);
      const sourceTex = ensureTexture(gl, "ultrasound:source", W, H);
      uploadSourceTexture(gl, sourceTex, input);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

      const markerArr = new Float32Array(6);
      for (let i = 0; i < 3; i++) {
        markerArr[i * 2] = markers[i][0];
        markerArr[i * 2 + 1] = markers[i][1];
      }

      drawPass(
        gl,
        null,
        W,
        H,
        cache.us,
        () => {
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, sourceTex.tex);
          gl.uniform1i(cache.us.uniforms.u_source, 0);
          gl.uniform2f(cache.us.uniforms.u_res, W, H);
          gl.uniform1f(cache.us.uniforms.u_halfAngleRad, halfAngleRad);
          gl.uniform1f(cache.us.uniforms.u_speckle, speckle);
          gl.uniform1f(cache.us.uniforms.u_brightness, brightness);
          gl.uniform1i(cache.us.uniforms.u_scanLines, scanLines ? 1 : 0);
          gl.uniform1i(cache.us.uniforms.u_numBeams, numBeams);
          gl.uniform1f(cache.us.uniforms.u_minRadius, minRadius);
          gl.uniform1f(cache.us.uniforms.u_maxRadius, maxRenderedRadius);
          gl.uniform1f(cache.us.uniforms.u_seed, ((frameIndex * 7919 + 31337) % 1000000) * 0.001);
          gl.uniform1f(cache.us.uniforms.u_apexY, apexY);
          gl.uniform1f(cache.us.uniforms.u_shadow, shadow);
          gl.uniform1i(cache.us.uniforms.u_amber, amber ? 1 : 0);
          gl.uniform2fv(cache.us.uniforms.u_markers, markerArr);
          gl.uniform1f(cache.us.uniforms.u_markerSize, markerSize);
          gl.uniform1i(cache.us.uniforms.u_showMarkers, showMarkers ? 1 : 0);
        },
        vao,
      );

      const rendered = readoutToCanvas(canvas, W, H);
      if (rendered) {
        const identity = paletteIsIdentity(palette);
        const out = identity ? rendered : applyPalettePassToCanvas(rendered, W, H, palette);
        if (out) {
          logFilterBackend(
            "Ultrasound",
            "WebGL2",
            `fanAngle=${fanAngle}${identity ? "" : "+palettePass"}`,
          );
          return out;
        }
      }
    }
  }

  logFilterWasmStatus("Ultrasound", false, "fallback JS");
  const output = cloneCanvas(input, false);
  const inputCtx = input.getContext("2d");
  const outputCtx = output.getContext("2d");
  if (!inputCtx || !outputCtx) return input;

  const buf = inputCtx.getImageData(0, 0, W, H).data;
  const outBuf = new Uint8ClampedArray(buf.length);

  const apexX = W / 2;

  // --- Step 1: Compute source luminance ---
  const lumRaw = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = getBufferIndex(x, y, W);
      lumRaw[y * W + x] =
        ((buf[i] * 0.2126 + buf[i + 1] * 0.7152 + buf[i + 2] * 0.0722) / 255) * (buf[i + 3] / 255);
    }
  }

  const sampleLuma = (x: number, y: number): number =>
    lumRaw[Math.max(0, Math.min(H - 1, y)) * W + Math.max(0, Math.min(W - 1, x))];

  // The same model as the shader above.
  const seed = frameIndex * 7919 + 31337;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = getBufferIndex(x, y, W);

      const dx = x - apexX;
      const dy = y - apexY;
      const dist = Math.sqrt(dx * dx + dy * dy);
      const angle = Math.atan2(dx, dy);

      // Outside the fan sector
      if (Math.abs(angle) > halfAngleRad || dist < minRadius || dist > maxRenderedRadius) {
        fillBufferPixel(outBuf, i, 0, 0, 0, buf[i + 3]);
        continue;
      }

      const beamF = ((angle + halfAngleRad) / (2 * halfAngleRad)) * (numBeams - 1);
      const span = Math.max(1, maxRenderedRadius - minRadius);
      const depthT = Math.max(0, Math.min(1, (dist - minRadius) / span));
      const wayX = dx / dist;
      const wayY = dy / dist;
      let blocked = 0;
      if (shadow > 0)
        for (let k = 0; k < 16; k++) {
          const back = ((k + 0.5) / 16) * (dist - minRadius);
          blocked += sampleLuma(Math.round(x - wayX * back), Math.round(y - wayY * back)) ** 3;
        }
      const lossDb = ultrasoundDepthLoss(depthT) + 3 * shadow * blocked * depthT;
      const cellF = beamF * 0.66;
      const grain = 1 + (speckleAt(cellF, depthT * 170) - 1) * speckle;
      const tissue = ultrasoundTissueEcho(sampleLuma(x, y), lossDb) * grain;
      const mirror = ultrasoundBoundaryEcho(
        (sampleLuma(x + 1, y) -
          sampleLuma(x - 1, y) +
          sampleLuma(x + 2, y) -
          sampleLuma(x - 2, y)) /
          2,
        (sampleLuma(x, y + 1) -
          sampleLuma(x, y - 1) +
          sampleLuma(x, y + 2) -
          sampleLuma(x, y - 2)) /
          2,
        wayX,
        wayY,
      );
      let echo = tissue + mirror * 10 ** (-lossDb / 20);
      const noise =
        10 ** ((-66 + 14 * depthT) / 20) *
        Math.sqrt(-2 * Math.log(Math.max(1e-6, 1 - valueNoise(cellF * 2, depthT * 340, seed))));
      echo = Math.sqrt(echo * echo + noise * noise * speckle) * brightness * 0.4;

      if (scanLines) {
        const beamDist = Math.abs(beamF - Math.round(beamF));
        echo *= 1 + 0.12 * Math.exp(-beamDist * beamDist * 120);
      }
      const lum = ultrasoundDisplayLevel(echo);

      const amberMix = lum * lum;
      const r = Math.round(lum * (amber ? 200 + 55 * amberMix : 255));
      const g = Math.round(lum * (amber ? 180 + 40 * amberMix : 255));
      const b2 = Math.round(lum * (amber ? 120 - 40 * amberMix : 255));

      fillBufferPixel(outBuf, i, r, g, b2, buf[i + 3]);
    }
  }

  // --- Step 3: Measurement marker crosses ---
  const markerColor = [220, 220, 100]; // yellowish

  if (showMarkers)
    for (const [mx, my] of markers) {
      // Only draw if inside the fan
      const mdx = mx - apexX;
      const mdy = my - apexY;
      const mAngle = Math.atan2(Math.abs(mdx), mdy);
      if (mAngle > halfAngleRad) continue;

      // Horizontal arm
      for (let kx = -markerSize; kx <= markerSize; kx++) {
        const px = mx + kx;
        if (px < 0 || px >= W) continue;
        const idx = getBufferIndex(px, my, W);
        fillBufferPixel(outBuf, idx, markerColor[0], markerColor[1], markerColor[2], buf[idx + 3]);
      }
      // Vertical arm
      for (let ky = -markerSize; ky <= markerSize; ky++) {
        const py = my + ky;
        if (py < 0 || py >= H) continue;
        const idx = getBufferIndex(mx, py, W);
        fillBufferPixel(outBuf, idx, markerColor[0], markerColor[1], markerColor[2], buf[idx + 3]);
      }
    }

  applyPaletteToBuffer(outBuf, outBuf, W, H, palette, options._wasmAcceleration !== false);
  outputCtx.putImageData(new ImageData(outBuf, W, H), 0, 0);
  return output;
};

export default defineFilter({
  name: "Ultrasound",
  func: ultrasound,
  options: defaults,
  optionTypes,
  defaults,
  description:
    "Scan by a curved probe, with the image as an impedance proxy: brighter places scatter more sound, edges facing the probe reflect it, and speckle widens with depth",
  temporal: true,
});
