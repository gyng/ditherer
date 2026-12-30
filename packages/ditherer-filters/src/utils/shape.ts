import { ENUM } from "../constants/controlTypes";
import {
  drawPass,
  ensureFloatTexture,
  getQuadVAO,
  linkProgram,
  type Program,
  type TexEntry,
} from "../gl/index";

// Guesses how near each place of a flat picture is. No model is involved, only what usually
// holds: outlines enclose things that bulge toward us, what runs along the top and sides is
// the background, lower things are nearer, and so are brighter ones, a little. Where much
// of the top is bright and not warm, and the bottom is not, what connects to it is sky.
//
// Four numbers spread over a small copy until they settle, but hardly across outlines:
// how far a shape bulges, how much a place belongs to the background, its light without
// texture, and how much it is sky. A coarse copy settles first and starts the next finer one.

// Longer side and rounds of spreading. Use fewer rounds on fine copies,
// or every highlight would become a dent.
const LEVELS = [
  [16, 40],
  [32, 24],
  [64, 12],
  [128, 5],
  [256, 2],
] as const;

/** Both renderers start with one small copy and stop before enlarging the picture. */
export function shapeLevels(width: number, height: number) {
  const longest = Math.max(width, height);
  const levels: [number, number, number][] = [];
  for (const [side, rounds] of LEVELS) {
    if (levels.length && side > longest) break;
    const scale = Math.min(1, side / longest);
    levels.push([
      Math.max(1, Math.round(width * scale)),
      Math.max(1, Math.round(height * scale)),
      rounds,
    ]);
  }
  return levels;
}

const HEAD = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;
`;

const COPY_FS = `${HEAD}
uniform sampler2D u_source;
uniform vec2 u_size;
void main() {
  vec4 sum = vec4(0.0);
  for (int y = 0; y < 6; y++) for (int x = 0; x < 6; x++) {
    vec4 c = texture(u_source, v_uv + ((vec2(x, y) + 0.5) / 6.0 - 0.5) / u_size);
    sum += vec4(c.rgb * c.a, c.a);
  }
  fragColor = vec4(sum.rgb / max(sum.a, 1e-4), sum.a / 36.0);
}`;

const SPREAD_FS = `${HEAD}
uniform sampler2D u_copy;
uniform sampler2D u_state;
uniform vec2 u_size;
uniform float u_isFirst;
float skyColor(vec3 c) { return smoothstep(0.42, 0.66, dot(c, vec3(0.2126, 0.7152, 0.0722))) * smoothstep(-0.09, -0.02, c.b - c.r); }
/** How much of a row has the color of sky. */
float skyAcross(int row, int last) {
  float sum = 0.0;
  for (int i = 0; i < 16; i++) sum += skyColor(texelFetch(u_copy, ivec2((i * 2 + 1) * (last + 1) / 32, row), 0).rgb);
  return sum / 16.0;
}
const ivec2 STEPS[4] = ivec2[4](ivec2(1, 0), ivec2(-1, 0), ivec2(0, 1), ivec2(0, -1));
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy), last = ivec2(u_size) - 1;
  vec4 here = texelFetch(u_copy, at, 0);
  float light = dot(here.rgb, vec3(0.2126, 0.7152, 0.0722));
  float cell = 1.0 / min(u_size.x, u_size.y);
  float bulge = 0.0, behind = 0.0, plain = light * 0.06, all_ = 0.0, sky = 0.0;
  float skyLike = skyColor(here.rgb) * smoothstep(0.25, 0.6, v_uv.y);
  for (int i = 0; i < 4; i++) {
    ivec2 to = at + STEPS[i];
    bool outside = any(lessThan(to, ivec2(0))) || any(greaterThan(to, last));
    if (outside) {
      if (to.y > last.y) sky = smoothstep(0.24, 0.36, skyAcross(last.y, last.x)) * (1.0 - smoothstep(0.45, 0.7, skyAcross(0, last.x)));
      // What is above and beside is far away. Below, the picture may go on either way.
      float up = to.y < 0 ? 0.55 : smoothstep(-0.1, 0.45, v_uv.y) * 0.45 + 0.55;
      float weight = to.y < 0 ? 0.4 : 1.0;
      behind += up * weight; all_ += weight;
      bulge += (to.y < 0 ? 0.8 : 0.3) * (u_isFirst > 0.5 ? 0.0 : texelFetch(u_state, at, 0).r);
      plain += light;
      continue;
    }
    vec4 there = texelFetch(u_copy, to, 0);
    vec3 d = here.rgb - there.rgb;
    float open = exp(-dot(d, d) * 90.0) * (1.0 - min(abs(here.a - there.a) * 2.0, 1.0));
    vec4 state = u_isFirst > 0.5 ? vec4(0.0, 0.5, light, 0.0) : textureLod(u_state, (vec2(to) + 0.5) / u_size, 0.0);
    bulge += open * state.r;
    sky = max(sky, state.a * smoothstep(0.2, 0.7, open));
    behind += (open + 0.004) * state.g;
    plain += open * state.b + (1.0 - open) * light;
    all_ += open + 0.004;
  }
  bulge = (bulge * 0.25 + cell * cell) / (1.0 + 14.0 * cell * cell);
  behind = behind / all_ / (1.0 + 2.0 * cell * cell);
  sky *= skyLike;
  behind = mix(behind, 1.0, sky);
  fragColor = vec4(bulge * (1.0 - sky), here.a < 0.5 ? 1.0 : behind, plain / 4.06, sky);
}`;

const SHARPEN_FS = `${HEAD}
uniform sampler2D u_source;
uniform sampler2D u_copy;
uniform sampler2D u_state;
uniform vec2 u_size;
void main() {
  vec4 here = texture(u_source, v_uv);
  vec2 q = v_uv * u_size - 0.5, base = floor(q);
  vec3 sum = vec3(0.0);
  float all_ = 0.0;
  for (int y = -1; y <= 2; y++) for (int x = -1; x <= 2; x++) {
    vec2 at = base + vec2(x, y), d = at - q;
    ivec2 texel = ivec2(clamp(at, vec2(0.0), u_size - 1.0));
    vec3 off = texelFetch(u_copy, texel, 0).rgb - here.rgb;
    // Settled on the side of the outline that this pixel has the color of.
    float weight = exp(-dot(d, d) * 0.7) * (exp(-dot(off, off) * 60.0) + 0.002);
    sum += texelFetch(u_state, texel, 0).rgb * weight;
    all_ += weight;
  }
  vec3 s = sum / all_;
  float bulge = sqrt(clamp(s.r * 30.0, 0.0, 1.0)) * (1.0 - 0.8 * s.g);
  float near = 0.45 * (1.0 - s.g) + 0.38 * bulge + 0.12 * s.b + 0.12 * (1.0 - v_uv.y);
  fragColor = vec4(here.a < 0.5 ? 0.0 : near, bulge, s.g, 1.0);
}`;

let programs: { copy: Program; spread: Program; sharpen: Program } | null = null;

/**
 * How near each place is, from 0 to 1 in red, in the size of the picture and the same way up
 * as `source`. Null where the browser cannot draw such numbers.
 */
export const shapeTexture = (
  gl: WebGL2RenderingContext,
  source: TexEntry,
  width: number,
  height: number,
): TexEntry | null => {
  programs ??= {
    copy: linkProgram(gl, COPY_FS, ["u_source", "u_size"]),
    spread: linkProgram(gl, SPREAD_FS, ["u_copy", "u_state", "u_size", "u_isFirst"]),
    sharpen: linkProgram(gl, SHARPEN_FS, ["u_source", "u_copy", "u_state", "u_size"]),
  };
  const { copy, spread, sharpen } = programs;
  const vao = getQuadVAO(gl);
  const target = (name: string, w: number, h: number) => {
    const texture = ensureFloatTexture(gl, `shape:${name}`, w, h);
    if (!texture) return null;
    gl.bindTexture(gl.TEXTURE_2D, texture.tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    return texture;
  };
  const draw = (
    into: TexEntry,
    program: Program,
    [w, h]: [number, number],
    inputs: Record<string, TexEntry>,
    isFirst = false,
  ) =>
    drawPass(
      gl,
      into,
      into.w,
      into.h,
      program,
      () => {
        for (const [unit, [name, texture]] of Object.entries(inputs).entries()) {
          gl.activeTexture(gl.TEXTURE0 + unit);
          gl.bindTexture(gl.TEXTURE_2D, texture.tex);
          gl.uniform1i(program.uniforms[name] ?? null, unit);
        }
        gl.uniform2f(program.uniforms.u_size ?? null, w, h);
        gl.uniform1f(program.uniforms.u_isFirst ?? null, isFirst ? 1 : 0);
      },
      vao,
    );

  let state: TexEntry | null = null;
  let guide: TexEntry | null = null;
  let size: [number, number] = [1, 1];
  for (const [level, [w, h, rounds]] of shapeLevels(width, height).entries()) {
    size = [w, h];
    guide = target(`copy${level}`, ...size);
    const pair = [target(`state${level}a`, ...size), target(`state${level}b`, ...size)] as const;
    if (!guide || !pair[0] || !pair[1]) return null;
    draw(guide, copy, size, { u_source: source });
    for (let round = 0; round < rounds; round++) {
      const into: TexEntry = pair[round % 2]!;
      // GL validates both samplers even when the first round ignores
      // u_state. A motion search can leave an integer texture on its unit.
      draw(into, spread, size, { u_copy: guide, u_state: state ?? guide }, !state);
      state = into;
    }
  }
  const shape = target("result", width, height);
  if (!shape || !guide || !state) return null;
  draw(shape, sharpen, size, { u_source: source, u_copy: guide, u_state: state });
  return shape;
};

export const SURFACE = { BRIGHTNESS: "BRIGHTNESS", SHAPE: "SHAPE" };

/** For filters that need a height at each place. What is saved without it uses the brightness. */
export const SURFACE_OPTION = {
  type: ENUM,
  options: [
    {
      name: "Brightness",
      value: SURFACE.BRIGHTNESS,
      desc: "Bright is high. Also right for a depth map.",
    },
    {
      name: "Guessed shape",
      value: SURFACE.SHAPE,
      desc: "Things bulge out from the background, whatever their color.",
    },
  ],
  default: SURFACE.BRIGHTNESS,
  label: "Height from",
  desc: "What decides how high each place is",
};
