import { BOOL, COLOR, ENUM, PALETTE, RANGE } from "../constants/controlTypes";
import { applyPalettePassToCanvas, paletteIsIdentity } from "../palettes/backend";
import { nearest } from "../palettes/index";
import type { EnumOption, FilterCanvas, FilterOptionDefinition } from "../filters/types";
import { SURFACE } from "./shape";
import { spatialIO, type SpatialIO, renderGLSinglePass, type ShaderTable } from "./glSinglePass";
import { logFilterBackend } from "./index";

export const signalNames = [
  "level",
  "bass",
  "mid",
  "treble",
  "pulse",
  "beat",
  "bpm",
  "beatHold",
  "onset",
  "spectralCentroid",
  "spectralFlux",
  "bandRatio",
  "stereoWidth",
  "stereoBalance",
  "zeroCrossing",
  "subKick",
  "bassEnvelope",
  "midEnvelope",
  "trebleEnvelope",
  "peakDecay",
  "roughness",
  "harmonic",
  "percussive",
  "tempoPhase",
  "barPhase",
  "barBeat",
  "beatConfidence",
  "macro1",
  "macro2",
  "macro3",
  "macro4",
];
type ShaderOptions = Record<string, FilterOptionDefinition>;

type ShaderFilter = {
  name: string;
  description: string;
  optionTypes: ShaderOptions;
  /** GLSL with `vec3 shade(vec2 p)`, where p is in pixels from the top left. */
  shader: string | ((source: string) => string);
  clock?: boolean;
  smooth?: boolean;
  /** Finds the direction of the shapes first, for `flowAt` and `heading`. */
  flow?: boolean;
  /**
   * Guesses how near each place is, for `nearAt` and `normalAt`. With a `surface` option, that
   * chooses between the guess and the brightness.
   */
  shape?: boolean;
  /** Works out numbers for the shader, which it reads from `uniform sampler2D u_flow`. */
  table?: (input: FilterCanvas, options: Record<string, unknown>) => ShaderTable | undefined;
  /**
   * GLSL with `vec3 finish(vec2 p)`, drawn after `shade`. It reads what that painted with
   * `painted(p)`, whose alpha is what `shade` put in `high`, such as the thickness of paint.
   */
  finish?: string;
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
/** The color of the picture. What is cut out has the colors next to it. */
vec3 src(vec2 p) { return raw(p).rgb; }
/** The average of a square around a point. */
vec3 area(vec2 p, float size) {
  vec3 sum = vec3(0.0);
  float coverage=0.0;
  for (int y = 0; y < 4; y++) for (int x = 0; x < 4; x++) {
    vec4 sampleColor=raw(p + (vec2(x, y) - 1.5) * size * 0.25);
    sum+=sampleColor.rgb*sampleColor.a;
    coverage+=sampleColor.a;
  }
  // A thin line in a cutout can lie between all of the samples.
  return coverage>0.0?sum/coverage:src(p);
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

const FLOW_HELPERS = `
uniform sampler2D u_flow;
/** Twice the angle of the contour in rg, and how clear it is in b. */
vec4 flowAt(vec2 p) { vec2 uv = clamp(p / u_res, 0.0, 1.0); return texture(u_flow, vec2(uv.x, 1.0 - uv.y)); }
/** Its angle, which jumps by half a turn only across the usual direction, where few strokes lie. */
float heading(vec2 p) { vec2 t = flowAt(p).rg * 2.0 - 1.0; return 0.5 * atan(t.x, -t.y + 1e-5) - 0.25 * PI; }
`;

const SHAPE_HELPERS = `
uniform sampler2D u_shape;
uniform float u_hasShape;
/** How near a place is, from 0 to 1. */
float nearAt(vec2 p) {
  if (u_hasShape < 0.5) return lum(src(p));
  vec2 uv = clamp(p / u_res, 0.0, 1.0);
  return texture(u_shape, vec2(uv.x, 1.0 - uv.y)).r;
}
/** Where the surface faces: x to the right, y down and z toward us. */
vec3 normalAt(vec2 p, float size, float strength) {
  vec2 slope = vec2(0.0);
  float all_ = 0.0;
  for (int i = 0; i < 16; i++) {
    float r = size * sqrt((float(i) + 0.5) / 16.0), a = float(i) * 2.39996;
    vec2 d = vec2(cos(a), sin(a)) * r;
    float rise = nearAt(p + d) - nearAt(p - d);
    // One thing in front of another is a step, not a steep slope.
    rise /= 1.0 + abs(rise) * 14.0;
    slope += d * rise; all_ += 2.0 * r * r * 0.5;
  }
  return normalize(vec3(-slope / all_ * strength * min(u_res.x, u_res.y), 1.0));
}
`;

export const FLOW_MAIN = `
void main() {
  vec2 p = vec2(v_uv.x, 1.0 - v_uv.y) * u_res;
  float s = max(2.0, min(u_res.x, u_res.y) / 180.0);
  // Where nothing gives a clear direction, strokes run diagonally. That also keeps the noise
  // of a video from turning them.
  vec2 tensor = vec2(0.0, -0.03);
  float all_ = 0.0;
  for (int j = -2; j <= 2; j++) for (int i = -2; i <= 2; i++) {
    vec2 q = p + vec2(i, j) * s;
    vec2 g = vec2(lum(src(q + vec2(s * 0.5, 0.0))) - lum(src(q - vec2(s * 0.5, 0.0))),
                  lum(src(q + vec2(0.0, s * 0.5))) - lum(src(q - vec2(0.0, s * 0.5))));
    float w = exp(-0.2 * float(i * i + j * j));
    // Turned by 90 degrees, from the slope to the contour.
    tensor += vec2(g.y * g.y - g.x * g.x, -2.0 * g.x * g.y) * w;
    all_ += dot(g, g) * w;
  }
  fragColor = vec4(normalize(tensor + vec2(1e-7, 0.0)) * 0.5 + 0.5, clamp(sqrt(all_) * 2.0, 0.0, 1.0), 1.0);
}`;

/** Saved links may hold anything. */
export const numberOr = (value: unknown, usual: unknown) => {
  const number =
    ["number", "string", "boolean"].includes(typeof value) && value !== "" ? Number(value) : NaN;
  return Number.isFinite(number) ? number : Number(usual) || 0;
};

// The WebGPU registry opts built-ins in by name. Dynamic source and
// caller-provided texture tables never enter this translation path.
type Source = {
  shape: boolean;
  flow: boolean;
  finish: string | undefined;
  shader: string;
  uniforms: [string, FilterOptionDefinition][];
  speed: unknown;
};
const sources = new WeakMap<object, Source>();
export const fixedSource = (fn: object) => sources.get(fn);

export function uniformValue(definition: FilterOptionDefinition, value: unknown) {
  if (definition.type === COLOR) {
    const [r, g, b] = (
      Array.isArray(value) && value.slice(0, 3).every(Number.isFinite) && value.length > 2
        ? value
        : definition.default
    ) as number[];
    return [r / 255, g / 255, b / 255] as const;
  }
  if (definition.type === ENUM) {
    const choices = (definition as { options: EnumOption[] }).options;
    const placeOf = (wanted: unknown) => choices.findIndex((c) => c.value === wanted);
    const chosen = placeOf(value);
    return chosen < 0 ? Math.max(0, placeOf(definition.default)) : chosen;
  }
  return numberOr(value, definition.default);
}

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
  clock = false,
  smooth = false,
  flow = false,
  shape = false,
  table,
  finish,
}: ShaderFilter) => {
  const types: ShaderOptions = { ...optionTypes, palette: PALETTE_OPTION };
  const defaults: Record<string, unknown> = Object.fromEntries(
    Object.entries(types).map(([key, option]) => [key, option.default]),
  );
  defaults.palette = { ...PALETTE_OPTION.default, options: { levels: 256 } };
  const uniforms = Object.entries(optionTypes).filter(([, { type }]) =>
    [RANGE, BOOL, ENUM, COLOR].includes(type as never),
  );
  const clockUniforms = clock ? ["beats", "bar", ...signalNames] : [];
  const head = `#version 300 es
precision highp float;
in vec2 v_uv; out vec4 fragColor;
uniform sampler2D u_source; uniform vec2 u_res; uniform float u_time;
${uniforms.map(([key, { type }]) => `uniform ${uniformType(type)} u_${key};`).join("\n")}
${clockUniforms.map((key) => "uniform float u_" + key + ";").join("\n")}
${COMMON}
${flow ? FLOW_HELPERS : table ? "uniform sampler2D u_flow;" : ""}${shape ? SHAPE_HELPERS : ""}`;
  const compose = (source: string) => `${head}
float high = 0.0;
${source}
void main() {
  vec2 p = vec2(v_uv.x, 1.0 - v_uv.y) * u_res;
  vec3 c = shade(p);
  fragColor = vec4(clamp(c, 0.0, 1.0), ${finish ? "clamp(high, 0.0, 1.0)" : "seen < 0.0 ? raw(p).a : seen"});
}`;
  const fixed = typeof shader === "string" ? compose(shader) : "";
  let last = "",
    dynamic = "";
  const flowShader = flow ? `${head.replace(FLOW_HELPERS, "")}${FLOW_MAIN}` : undefined;
  const finishShader =
    finish &&
    `${head}
uniform sampler2D u_painted;
vec4 painted(vec2 p) { vec2 uv = clamp(p / u_res, 0.0, 1.0); return texture(u_painted, vec2(uv.x, 1.0 - uv.y)); }
${finish}
void main() {
  vec2 p = vec2(v_uv.x, 1.0 - v_uv.y) * u_res;
  vec3 c = finish(p);
  fragColor = vec4(clamp(c, 0.0, 1.0), seen < 0.0 ? raw(p).a : seen);
}`;

  const func = (input: FilterCanvas, given: Record<string, unknown> = defaults) => {
    const options = { ...defaults, ...given } as Record<string, never> & {
      speed?: number;
      _frameIndex?: number;
    };
    const { width, height } = input;
    const surfaces = (types.surface as { options?: EnumOption[] } | undefined)?.options;
    const surface = surfaces?.some(({ value }) => value === options.surface)
      ? options.surface
      : types.surface?.default;
    const guesses = shape && surface !== SURFACE.BRIGHTNESS;
    if (typeof shader === "function") {
      const text = String(given.shader ?? defaults.shader);
      if (!dynamic || last !== text) {
        dynamic = compose(shader(text));
        last = text;
      }
    }
    const rendered = renderGLSinglePass({
      io: (given as { [spatialIO]?: SpatialIO })[spatialIO],
      source: input,
      width,
      height,
      key: name,
      fragmentShader: fixed || dynamic,
      variable: typeof shader === "function",
      flowShader,
      table: table?.(input, options),
      fill: true,
      shape: guesses,
      finishShader,
      smooth: smooth || typeof shader === "function" || flow || guesses || !!finish,
      uniformNames: [
        "u_time",
        ...clockUniforms.map((k) => "u_" + k),
        ...uniforms.map(([key]) => `u_${key}`),
      ],
      setUniforms: (gl, at) => {
        const speed = numberOr(options.speed, types.speed?.default);
        const elapsed = (options._frameIndex ?? 0) * 0.04;
        gl.uniform1f(
          at.u_time ?? null,
          clock ? numberOr(given._seconds, elapsed) : elapsed * speed,
        );
        if (clock) {
          const values = given._signals as Record<string, unknown> | undefined;
          const beats = numberOr(given._beats, elapsed * 2);
          gl.uniform1f(at.u_beats ?? null, beats);
          gl.uniform1f(at.u_bar ?? null, numberOr(given._bar, 1 + Math.floor(beats / 4)));
          for (const name of signalNames)
            gl.uniform1f(at["u_" + name] ?? null, numberOr(values?.[name], 0));
        }
        for (const [key, definition] of uniforms) {
          const value = uniformValue(definition, options[key]);
          const place = at[`u_${key}`] ?? null;
          if (typeof value === "number") gl.uniform1f(place, value);
          else gl.uniform3f(place, value[0], value[1], value[2]);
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

  if (typeof shader === "string" && !table && !smooth && !(shape && flow))
    sources.set(func, { shape, flow, finish, shader, uniforms, speed: types.speed?.default });

  return {
    name,
    func,
    optionTypes: types,
    options: defaults,
    defaults,
    description,
    spatialPass:
      typeof shader === "string" &&
      !/\bseen\b/.test(shader) &&
      !shape &&
      !table &&
      !flow &&
      !finish &&
      !clock,
    requiresGL: true,
    ...(animated && { temporal: true, autoAnimate: true, autoAnimateFps: 24 }),
  };
};
