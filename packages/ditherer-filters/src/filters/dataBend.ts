import { RANGE, ENUM, PALETTE } from "../constants/controlTypes";
import { nearest } from "../palettes/index";
import { applyPalettePassToCanvas, applyPaletteToBuffer } from "../palettes/backend";
import { cloneCanvas, logFilterBackend } from "../utils/index";
import {
  normalizeEnumOption,
  normalizePaletteOption,
  normalizeRangeOption,
} from "../utils/filterOptions";
import { renderGLSinglePass } from "../utils/glSinglePass";
import { defineFilter, type FilterOptionValues } from "./types";

const EFFECT = {
  ECHO: "ECHO",
  REVERB: "REVERB",
  BITCRUSH: "BITCRUSH",
  REVERSE: "REVERSE",
} as const;
const EFFECTS = [EFFECT.ECHO, EFFECT.REVERB, EFFECT.BITCRUSH, EFFECT.REVERSE] as const;

export const optionTypes = {
  effect: {
    type: ENUM,
    options: [
      { name: "Echo", value: EFFECT.ECHO },
      { name: "Reverb", value: EFFECT.REVERB },
      { name: "Bitcrush", value: EFFECT.BITCRUSH },
      { name: "Backwards", value: EFFECT.REVERSE },
    ],
    default: EFFECT.ECHO,
    desc: "Audio-style corruption applied to the raw pixel byte stream",
  },
  intensity: { type: RANGE, range: [0, 1], step: 0.05, default: 0.5, desc: "Effect strength" },
  offset: {
    type: RANGE,
    range: [1, 500],
    step: 1,
    default: 100,
    desc: "Byte offset for echo/reverb/reverse — unaligned to the 4-byte pixel stride, so channels bleed",
  },
  palette: { type: PALETTE, default: nearest, desc: "Optional output palette and quantization" },
};

export const defaults = {
  effect: optionTypes.effect.default,
  intensity: optionTypes.intensity.default,
  offset: optionTypes.offset.default,
  palette: { ...optionTypes.palette.default, options: { levels: 256 } },
};

const clamp255 = (v: number): number => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v));

// The byte stream as a shader reads it. Halves round up like Math.round, with a little to spare for
// the lesser precision of the GPU.
const FS = `#version 300 es
precision highp float;
precision highp int;
in vec2 v_uv;
out vec4 fragColor;
uniform sampler2D u_source;
uniform vec2 u_res;
uniform int u_effect;
uniform int u_offset;
uniform float u_intensity;
uniform float u_step;

float byteAt(int i) {
  int width = int(u_res.x);
  int pixel = i >> 2;
  vec4 color = texelFetch(u_source, ivec2(pixel % width, int(u_res.y) - 1 - pixel / width), 0);
  return floor(color[i & 3] * 255.0 + 0.5);
}

float whole(float value) { return floor(value + 0.5002); }

float bend(int i) {
  if (u_effect == 0) {
    float value = byteAt(i);
    return i < u_offset ? value : whole(value + (byteAt(i - u_offset) - 128.0) * u_intensity);
  }
  if (u_effect == 1) {
    float value = byteAt(i);
    float decay = u_intensity;
    for (int echo = 1; echo <= 5; echo++) {
      decay *= 0.6;
      if (i < u_offset * echo) break;
      value += (byteAt(i - u_offset * echo) - 128.0) * decay;
    }
    return whole(value);
  }
  if (u_effect == 2) {
    return whole(byteAt(i - i % u_offset) / u_step) * u_step;
  }
  int count = int(u_res.x) * int(u_res.y) * 4;
  int place = i % (u_offset * 2);
  if (place >= u_offset) return byteAt(i);
  int start = i - place;
  return byteAt(start + min(start + u_offset, count) - 1 - i);
}

void main() {
  ivec2 here = ivec2(v_uv * u_res);
  int i = ((int(u_res.y) - 1 - here.y) * int(u_res.x) + here.x) * 4;
  vec3 color = vec3(bend(i), bend(i + 1), bend(i + 2));
  fragColor = vec4(clamp(color, 0.0, 255.0), byteAt(i + 3)) / 255.0;
}`;

/** The distance between the levels that are left when bits are dropped. */
const crushStep = (intensity: number) => 2 ** (8 - Math.max(1, Math.round(8 - intensity * 6)));
const crushRun = (offset: number) => Math.max(1, Math.round(offset / 10));
const reverseChunk = (offset: number) => Math.max(2, offset);

export function bendSettings(options: FilterOptionValues) {
  const effect = normalizeEnumOption(options.effect, EFFECTS, defaults.effect);
  const intensity = normalizeRangeOption(options.intensity, defaults.intensity, 0, 1);
  const offset = normalizeRangeOption(options.offset, defaults.offset, 1, 500, true);
  const bytes =
    effect === EFFECT.BITCRUSH
      ? crushRun(offset)
      : effect === EFFECT.REVERSE
        ? reverseChunk(offset)
        : offset;
  return {
    effect,
    intensity,
    offset,
    bytes,
    mode: EFFECTS.indexOf(effect),
    step: crushStep(intensity),
  };
}

// Databending opens the raw image byte stream in an audio editor and applies
// DSP. The glitch character comes from operating on the *flat interleaved*
// byte stream (so a delay bleeds R into G/B and shears rows) and from treating
// each byte as a bipolar audio sample about a 128 midpoint (so an echo can
// darken as well as brighten). The previous filter stepped i += 4 per channel
// and only ever added toward white — a per-channel ghost, not a databend.
const dataBend = (input: any, options: Partial<typeof defaults> = defaults) => {
  const { effect, intensity, offset, bytes, mode, step } = bendSettings(options);
  const palette = normalizePaletteOption(options.palette, defaults.palette);
  const { _webglAcceleration, _wasmAcceleration } = options as {
    _webglAcceleration?: boolean;
    _wasmAcceleration?: boolean;
  };
  if (_webglAcceleration !== false) {
    const rendered = renderGLSinglePass({
      source: input,
      width: input.width,
      height: input.height,
      key: "dataBend",
      fragmentShader: FS,
      uniformNames: ["u_effect", "u_offset", "u_intensity", "u_step"],
      setUniforms: (gl, uniforms) => {
        gl.uniform1i(uniforms.u_effect, mode);
        gl.uniform1i(uniforms.u_offset, bytes);
        gl.uniform1f(uniforms.u_intensity, intensity);
        gl.uniform1f(uniforms.u_step, step);
      },
    });
    if (rendered) {
      logFilterBackend("Data Bend", "WebGL2", effect);
      const { width, height } = input;
      const usesWasm = _wasmAcceleration !== false;
      return applyPalettePassToCanvas(rendered, width, height, palette, usesWasm) ?? rendered;
    }
  }

  const output = cloneCanvas(input, false);
  const inputCtx = input.getContext("2d");
  const outputCtx = output.getContext("2d");
  if (!inputCtx || !outputCtx) return input;

  const W = input.width,
    H = input.height;
  const buf = inputCtx.getImageData(0, 0, W, H).data;
  const outBuf = new Uint8ClampedArray(buf.length);
  outBuf.set(buf);
  const n = outBuf.length;

  switch (effect) {
    case EFFECT.ECHO: {
      // Bipolar echo on the flat byte stream: out = signal + decay*(delayed-128).
      const delay = offset; // bytes, deliberately not a multiple of 4
      const decay = intensity;
      for (let i = delay; i < n; i++) {
        outBuf[i] = clamp255(buf[i] + (buf[i - delay] - 128) * decay);
      }
      break;
    }
    case EFFECT.REVERB: {
      const acc = new Float32Array(n);
      for (let i = 0; i < n; i++) acc[i] = buf[i];
      for (let echo = 1; echo <= 5; echo++) {
        const delay = offset * echo;
        const decay = intensity * Math.pow(0.6, echo);
        if (delay >= n) break;
        for (let i = delay; i < n; i++) {
          acc[i] += (buf[i - delay] - 128) * decay;
        }
      }
      for (let i = 0; i < n; i++) outBuf[i] = clamp255(acc[i]);
      break;
    }
    case EFFECT.BITCRUSH: {
      // Bit-depth reduction plus sample-rate decimation, on the flat stream.
      for (let i = 0; i < n; i++) outBuf[i] = Math.min(255, Math.round(buf[i] / step) * step);
      for (let i = 0; i < n; i++) {
        const aligned = Math.floor(i / bytes) * bytes;
        if (aligned !== i) outBuf[i] = outBuf[aligned];
      }
      break;
    }
    case EFFECT.REVERSE: {
      // Reverse raw byte chunks — scrambles channel order like a real databend.
      const chunk = bytes;
      for (let start = 0; start < n; start += chunk * 2) {
        const end = Math.min(start + chunk, n);
        for (let i = start, j = end - 1; i < j; i++, j--) {
          const tmp = outBuf[i];
          outBuf[i] = outBuf[j];
          outBuf[j] = tmp;
        }
      }
      break;
    }
  }

  // Restore alpha so transparency does not flicker from the byte-stream ops.
  for (let i = 3; i < n; i += 4) outBuf[i] = buf[i];

  applyPaletteToBuffer(outBuf, outBuf, W, H, palette, _wasmAcceleration !== false);

  outputCtx.putImageData(new ImageData(outBuf, W, H), 0, 0);
  return output;
};

export default defineFilter({
  name: "Data Bend",
  func: dataBend,
  optionTypes,
  options: defaults,
  defaults,
});
