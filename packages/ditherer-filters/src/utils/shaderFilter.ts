import { BOOL, COLOR, ENUM, PALETTE, RANGE } from "../constants/controlTypes";
import { applyPalettePassToCanvas, paletteIsIdentity } from "../palettes/backend";
import { nearest } from "../palettes/index";
import type { EnumOption, FilterCanvas, FilterOptionDefinition } from "../filters/types";
import { renderGLSinglePass } from "./glSinglePass";
import { logFilterBackend } from "./index";

type ShaderOptions = Record<string, FilterOptionDefinition>;

type ShaderFilter = {
  name: string;
  description: string;
  optionTypes: ShaderOptions;
  /** GLSL with `vec3 shade(vec2 p)`, where p is in pixels from the top left. */
  shader: string;
  /** Has a `speed` option, and gets the time in `u_time`. */
  animated?: boolean;
};

const PALETTE_OPTION = { type: PALETTE, default: nearest, desc: "Optional output palette" };

/** Helpers for every shader. The light comes from the top left. */
const COMMON = `
const float PI = 3.14159265;
/** The alpha of what is shown. A shader sets it when it shows another place than p. */
float seen = -1.0;
float lum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
vec4 raw(vec2 p) { vec2 uv = clamp(p / u_res, 0.0, 1.0); return texture(u_source, vec2(uv.x, 1.0 - uv.y)); }
vec3 src(vec2 p) { return raw(p).rgb; }
/** The average of a square around a point. */
vec3 area(vec2 p, float size) {
  vec3 sum = vec3(0.0);
  for (int y = 0; y < 4; y++) for (int x = 0; x < 4; x++)
    sum += src(p + (vec2(x, y) - 1.5) * size * 0.25);
  return sum / 16.0;
}
float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
vec2 hash2(vec2 p) { return vec2(hash(p), hash(p + 57.31)); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x),
             mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) {
  return 0.53 * noise(p) + 0.27 * noise(p * 2.03 + 7.1) + 0.2 * noise(p * 4.01 + 3.7);
}
mat2 turn(float a) { float c = cos(a), s = sin(a); return mat2(c, s, -s, c); }
/** 1 inside, 0 outside, with an edge one pixel wide. */
float inside(float d) { return clamp(0.5 - d, 0.0, 1.0); }
`;

const uniformType = (type: string) => (type === COLOR ? "vec3" : "float");

/**
 * A filter that is one shader over the picture. Each option is a uniform named
 * after it: a number, 0 or 1, the place of the choice in its list, or a color.
 */
export const shaderFilter = ({
  name,
  description,
  optionTypes,
  shader,
  animated = false,
}: ShaderFilter) => {
  const types: ShaderOptions = { ...optionTypes, palette: PALETTE_OPTION };
  const defaults: Record<string, unknown> = Object.fromEntries(
    Object.entries(types).map(([key, option]) => [key, option.default]),
  );
  defaults.palette = { ...PALETTE_OPTION.default, options: { levels: 256 } };
  const uniforms = Object.entries(optionTypes).filter(([, { type }]) =>
    [RANGE, BOOL, ENUM, COLOR].includes(type as never),
  );
  const fragmentShader = `#version 300 es
precision highp float;
in vec2 v_uv; out vec4 fragColor;
uniform sampler2D u_source; uniform vec2 u_res; uniform float u_time;
${uniforms.map(([key, { type }]) => `uniform ${uniformType(type)} u_${key};`).join("\n")}
${COMMON}
${shader}
void main() {
  vec2 p = vec2(v_uv.x, 1.0 - v_uv.y) * u_res;
  vec3 c = shade(p);
  fragColor = vec4(clamp(c, 0.0, 1.0), seen < 0.0 ? raw(p).a : seen);
}`;

  const func = (input: FilterCanvas, given: Record<string, unknown> = defaults) => {
    const options = { ...defaults, ...given } as Record<string, never> & {
      speed?: number;
      _frameIndex?: number;
    };
    const { width, height } = input;
    const rendered = renderGLSinglePass({
      source: input,
      width,
      height,
      key: name,
      fragmentShader,
      uniformNames: ["u_time", ...uniforms.map(([key]) => `u_${key}`)],
      setUniforms: (gl, at) => {
        gl.uniform1f(at.u_time ?? null, (options._frameIndex ?? 0) * 0.04 * (options.speed ?? 0));
        for (const [key, definition] of uniforms) {
          const value: unknown = options[key];
          const place = at[`u_${key}`] ?? null;
          if (definition.type === COLOR) {
            const [r, g, b] = value as number[];
            gl.uniform3f(place, r / 255, g / 255, b / 255);
          } else if (definition.type === ENUM) {
            const choices = (definition as { options: EnumOption[] }).options;
            gl.uniform1f(
              place,
              Math.max(
                0,
                choices.findIndex((choice) => choice.value === value),
              ),
            );
          } else {
            gl.uniform1f(place, Number(value));
          }
        }
      },
    });
    if (!rendered) return input;
    const isPlain = paletteIsIdentity(options.palette);
    logFilterBackend(name, "WebGL2", isPlain ? "" : "palettePass");
    return isPlain
      ? rendered
      : (applyPalettePassToCanvas(rendered, width, height, options.palette) ?? rendered);
  };

  return {
    name,
    func,
    optionTypes: types,
    options: defaults,
    defaults,
    description,
    requiresGL: true,
    ...(animated && { temporal: true, autoAnimate: true, autoAnimateFps: 24 }),
  };
};
