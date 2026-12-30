import type { ColorOperation, FilterCanvas, FilterOptionValues } from "../filters/types";
import type { ColorGroup } from "./colorFusion";
import { logFilterBackend } from "./index";
import { applyPalettePassToCanvas, paletteIsIdentity } from "../palettes/backend";
import {
  drawPass,
  ensureTexture,
  ensureFloatTexture,
  releasePooledTexture,
  getGLCtx,
  getQuadVAO,
  linkProgram,
  readoutToCanvas,
  resizeGLCanvas,
  uploadSourceTexture,
  type Program,
} from "../gl/index";

const COLOR_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_source;
uniform sampler2D u_curve;
float lookup(float x) {
  return texelFetch(u_curve,ivec2(int(clamp(floor(x*255.0+0.5),0.0,255.0)),0),0).r;
}
uniform vec4 u_ops[32];
uniform int u_count;
uniform int u_round;
uniform int   u_linearize;
uniform float u_levels;
uniform vec3 u_luma;

vec3 srgbToLinear(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
}
vec3 linearToSrgb(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}

// Contract toward mid-gray for negative values. Keep the positive cubic.
vec3 applyContrast(vec3 c, float factor) {
  vec3 n = c - 0.5;
  if (factor < 0.0) return 0.5 + n / (1.0 - 0.5 * factor);
  n = clamp(n, -0.5, 0.5);
  return n + factor * (n - 1.0) * n * (n - 0.5) + 0.5;
}

// Matches utils.brightness: (p * exposure) + factor, all in 255 space.
vec3 applyBrightness(vec3 c, float factor, float exposure) {
  return c * exposure + factor / 255.0;
}

vec3 applyGamma(vec3 c, float g) {
  return pow(max(c, 0.0), vec3(1.0 / max(abs(g), 1e-4)));
}

void main() {
  vec4 c = texture(u_source, v_uv);
  vec3 rgb = c.rgb;
  // Two vec4s per instruction. The final component identifies the operation.
  for (int i = 0; i < 16; i++) {
    if (i >= u_count) break;
    vec4 op = u_ops[i * 2], flags = u_ops[i * 2 + 1];
    if (flags.w > 5.5) {
      if(op.x>4.5){
        for(int k=0;k<3;k++)rgb[k]=texelFetch(u_curve,ivec2(int(floor(rgb[k]*255.0+0.5)),0),0)[k];
      }else if(op.x < 0.5) rgb=vec3(lookup(rgb.r),lookup(rgb.g),lookup(rgb.b));
      else if(op.x < 3.5) { int k=int(op.x)-1; rgb[k]=lookup(rgb[k]); }
      else {
        float lum=u_luma.r*rgb.r+u_luma.g*rgb.g+u_luma.b*rgb.b;
        float mapped=lookup(lum);
        vec3 scaled=clamp(rgb*(mapped/max(lum,1e-6)),0.0,1.0);
        rgb=mix(vec3(mapped),scaled,clamp(lum*50.0,0.0,1.0));
      }
    } else if(flags.w > 4.5) {
      vec3 v=u_linearize==1?srgbToLinear(rgb):rgb;
      vec3 t=clamp((v-op.x)/max(1e-6,op.y-op.x),0.0,1.0);
      v=clamp(op.z+pow(t,vec3(flags.x))*(op.w-op.z),0.0,1.0);
      rgb=u_linearize==1?linearToSrgb(v):v;
    } else if(flags.w > 3.5) {
      uint steps=uint(op.x);
      uvec3 level=uvec3(floor(rgb*op.x+0.5));
      rgb=vec3((level*255u+steps/2u)/steps)/255.0;
    } else if(flags.w > 2.5) {
      vec3 src=rgb*255.0;
      vec3 sep=min(vec3(255.0),vec3(
        0.393*src.r+0.769*src.g+0.189*src.b,
        0.349*src.r+0.686*src.g+0.168*src.b,
        0.272*src.r+0.534*src.g+0.131*src.b));
      rgb=(src+(sep-src)*op.x)/255.0;
    } else if (flags.w > 1.5) {
      if (u_linearize == 1) {
        vec3 lin = srgbToLinear(rgb);
        rgb = linearToSrgb(vec3(u_luma.r * lin.r + u_luma.g * lin.g + u_luma.b * lin.b));
      } else {
        rgb = vec3((rgb.r + rgb.g + rgb.b) / 3.0);
      }
    } else if (flags.w > 0.5) {
      rgb = mix(rgb, 1.0 - rgb, flags.xyz);
    } else {
      if (u_linearize == 1) rgb = srgbToLinear(rgb);
      rgb = applyGamma(applyContrast(applyBrightness(rgb, op.x, op.z), op.y), op.w);
      if (u_linearize == 1) rgb = linearToSrgb(rgb);
      rgb = clamp(rgb, 0.0, 1.0);
    }
    if (u_round == 1 && i + 1 < u_count) rgb = floor(rgb * 255.0 + 0.5) / 255.0;
  }
  if (u_levels > 1.5) {
    float q = u_levels - 1.0;
    rgb = floor(rgb * q + 0.5) / q;
  }
  fragColor = vec4(clamp(rgb, 0.0, 1.0), c.a);
}
`;

type Cache = { pass: Program };
let _cache: Cache | null = null;
const initCache = (gl: WebGL2RenderingContext): Cache => {
  if (_cache) return _cache;
  _cache = {
    pass: linkProgram(gl, COLOR_FS, [
      "u_source",
      "u_curve",
      "u_ops[0]",
      "u_count",
      "u_round",
      "u_linearize",
      "u_levels",
      "u_luma",
    ] as const),
  };
  return _cache;
};

// One curve table per pass. Later passes read the prior framebuffer directly.
export function pack(op: ColorOperation, values: number[]) {
  switch (op.kind) {
    case "adjust":
      values.push(op.brightness, op.contrast, op.exposure, op.gamma, 0, 0, 0, 0);
      break;
    case "invert":
      values.push(0, 0, 0, 0, +op.red, +op.green, +op.blue, 1);
      break;
    case "gray":
      values.push(0, 0, 0, 0, 0, 0, 0, 2);
      break;
    case "sepia":
      values.push(op.intensity, 0, 0, 0, 0, 0, 0, 3);
      break;
    case "posterize":
      values.push(Math.max(1, Math.round(op.levels) - 1), 0, 0, 0, 0, 0, 0, 4);
      break;
    case "levels":
      values.push(
        op.black / 255,
        op.white / 255,
        op.low / 255,
        op.high / 255,
        1 / Math.max(0.0001, op.gamma),
        0,
        0,
        5,
      );
      break;
    case "curve":
      values.push(op.channel, 0, 0, 0, 0, 0, 0, 6);
      break;
  }
}
export const renderColorPass = (
  input: FilterCanvas,
  options: FilterOptionValues,
  group?: ColorGroup,
) => {
  const { brightness, contrast, exposure, gamma, palette } = options as {
    brightness: number;
    contrast: number;
    exposure: number;
    gamma: number;
    palette?: Parameters<typeof paletteIsIdentity>[0];
  };
  const linearize = options._linearize === true;
  const W = input.width;
  const H = input.height;

  const ctx = getGLCtx();
  if (!ctx) return input;
  const { gl, canvas } = ctx;
  const cache = initCache(gl);
  const vao = getQuadVAO(gl);
  resizeGLCanvas(canvas, W, H);
  const sourceTex = ensureTexture(gl, "brightnessContrast:source", W, H);
  uploadSourceTexture(gl, sourceTex, input);

  const identity = paletteIsIdentity(palette);
  let source = sourceTex,
    slot = 0,
    index = 0;
  const operations = group?.ops ?? [
    { kind: "adjust" as const, brightness, contrast, exposure, gamma, highPrecision: false },
  ];
  const table = ensureTexture(gl, "color:curve", 256, 1);
  const scratch = ["color:ping", "color:pong"];
  while (index < operations.length) {
    const values: number[] = [];
    let curve: Uint8Array | undefined;
    while (index < operations.length) {
      const op = operations[index];
      if (op.kind === "curve") {
        if (curve) break;
        curve = op.lut;
      }
      pack(op, values);
      index++;
    }
    if (curve) {
      const pixels = curve;
      gl.bindTexture(gl.TEXTURE_2D, table.tex);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 256, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    }
    const name = scratch[slot];
    const target =
      index === operations.length
        ? null
        : ((!group?.round ? ensureFloatTexture(gl, name + ":half", W, H) : null) ??
          ensureTexture(gl, name + ":byte", W, H));
    drawPass(
      gl,
      target,
      W,
      H,
      cache.pass,
      () => {
        const u = cache.pass.uniforms;
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, table.tex);
        gl.uniform1i(u.u_curve, 1);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, source.tex);
        gl.uniform1i(u.u_source, 0);
        gl.uniform3fv(
          u.u_luma,
          group?.displayP3 ? [0.22897456, 0.69173852, 0.07928692] : [0.2126, 0.7152, 0.0722],
        );
        gl.uniform1i(u.u_round, group?.round ? 1 : 0);
        gl.uniform4fv(u["u_ops[0]"], values);
        gl.uniform1i(u.u_count, values.length / 8);
        gl.uniform1i(u.u_linearize, linearize ? 1 : 0);
        const pOpts = (palette as { options?: { levels?: number } })?.options;
        gl.uniform1f(
          u.u_levels,
          target && !group?.round ? 0 : identity ? (pOpts?.levels ?? 256) : 256,
        );
      },
      vao,
    );
    if (target) {
      source = target;
      slot = 1 - slot;
    }
  }
  // Retain at most 64 MiB of color scratch across calls. Oversize images
  // release both slots immediately, and switching formats drops old targets.
  if (source !== sourceTex)
    for (const name of scratch) {
      for (const format of ["half", "byte"])
        if (W * H * 16 > 64 * 1024 * 1024 || format !== (group?.round ? "byte" : "half"))
          releasePooledTexture(name + ":" + format);
    }
  const rendered = readoutToCanvas(canvas, W, H);
  if (!rendered) return input;
  const out = identity ? rendered : applyPalettePassToCanvas(rendered, W, H, palette);
  if (!group)
    logFilterBackend(
      "Brightness/Contrast",
      "WebGL2",
      `${linearize ? "linearized" : "direct"}${identity ? "" : "+palettePass"}`,
    );
  return out ?? input;
};

export const renderColorRun = (input: FilterCanvas, group: ColorGroup, linearize: boolean) =>
  renderColorPass(input, { _linearize: linearize }, group);
