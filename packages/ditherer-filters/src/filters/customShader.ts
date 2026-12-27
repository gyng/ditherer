import { COLOR, RANGE, TEXT } from "../constants/controlTypes";
import { allowCode, codeAllowed } from "../utils/codePolicy";
import { shaderFilter, signalNames } from "../utils/shaderFilter";

export const examples = {
  Wave: `// knob1: Bend
// knob2: Speed
vec3 shade(vec2 p) {
  p.x += sin(p.y * 0.05 + u_time * 6.0 * u_knob2) * 40.0 * u_knob1;
  return src(p);
}`,
  "Beat ink": `// tint: Ink
// knob1: Depth
vec3 shade(vec2 p) {
  float edge = noise(p / 32.0 + u_bar);
  return mix(src(p), u_tint, edge * u_knob1 * (0.4 + 0.6 * max(u_bass, fract(u_beats))));
}`,
  Trails: `// knob1: Trail length
// knob2: Drift
vec3 shade(vec2 p) {
  return mix(src(p), previous(p - vec2(u_knob2 * 6.0, 0.0)), u_knob1 * 0.95);
}`,
};
const bundled = new Set(Object.values(examples));
for (const text of bundled) allowCode({ kind: "Custom shader", text });

export function knobLabels(text: string) {
  return Object.fromEntries(
    [
      ...text.slice(0, 16384).matchAll(/^[ \t]*\/\/ *(knob[1-4]|tint|accent) *: *([^\n]{1,40})$/gm),
    ].map((m) => [m[1], m[2].trim()]),
  );
}
export function shaderError(error: unknown) {
  const log = (error instanceof Error ? error.message : String(error))
    .split("--- src ---")[0]
    .slice(0, 512);
  return log.replace(/(?:ERROR: *)?\d+:(\d+):/g, "Line $1:");
}
export function fragment(text: string) {
  if (text.length > 16384) throw new Error("Shader exceeds 16384 characters");
  // Keep the editable subset small. This is a limit on work, not a sandbox.
  text = text.replace(/\r\n?/g, "\n");
  const body = text.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (s) => s.replace(/[^\n]/g, " "));
  const invalid = /[#\\]|\b(for|while|do|discard|uniform|layout)\b/.exec(body);
  if (invalid)
    throw new Error(
      "Line " +
        body.slice(0, invalid.index).split("\n").length +
        ": no loops, directives, discard or extra uniforms",
    );
  const toy = /\bvoid\s+mainImage\s*\(/.test(body);
  return `vec3 previous(vec2 p){return texture(u_flow,clamp(p/u_res,0.0,1.0)).rgb;}
#define u_progress u_knob1
${toy ? "#define iTime u_time\n#define iResolution vec3(u_res,1.0)\n#define iChannel0 u_source" : ""}
#line 1
${text}
${toy ? "vec3 shade(vec2 p){vec4 c=vec4(0.); mainImage(c,vec2(p.x,u_res.y-p.y));return c.rgb;}" : ""}`;
}
const knob = {
  type: RANGE,
  range: [0, 1] as [number, number],
  step: 0.01,
  default: 0.5,
  desc: "Shader control from zero to one",
};
// A range alongside each picker lets keyframes, LFOs and MIDI sweep its hue.
const hue = {
  type: RANGE,
  range: [-180, 180] as [number, number],
  step: 1,
  default: 0,
  desc: "Rotate the selected color in degrees. Map or animate this range to vary its hue.",
};
export function rotateTint(color: unknown, degrees: unknown) {
  if (
    !Array.isArray(color) ||
    color.length < 3 ||
    !color.every(Number.isFinite) ||
    typeof degrees !== "number" ||
    !Number.isFinite(degrees) ||
    !degrees
  )
    return color;
  const a = (degrees * Math.PI) / 180;
  const c = Math.cos(a),
    s = Math.sin(a) / Math.sqrt(3);
  const gray = (color[0] + color[1] + color[2]) / 3;
  const channel = (i: number) =>
    Math.round(
      Math.max(
        0,
        Math.min(255, gray + c * (color[i] - gray) + s * (color[(i + 2) % 3] - color[(i + 1) % 3])),
      ),
    );
  return [channel(0), channel(1), channel(2), color[3] ?? 255];
}
export const shaderHelp =
  "Write vec3 shade(vec2 p) in pixels from the top left. Use src(p), previous(p), noise(p), u_res, u_time in seconds, u_beats, u_bar, u_knob1 to u_knob4 and vec3 u_tint and u_accent. Name a knob with // knob1: Depth or // tint: Sky. Map tintHue or accentHue for color sweeps. Single pass, no loops or directives. Signals use u_ followed by " +
  signalNames.join(", ") +
  ".";
const base = shaderFilter({
  name: "Custom shader",
  description: shaderHelp,
  animated: true,
  clock: true,
  shader: fragment,
  table: (input, options) => {
    if (!/\b(previous|u_flow)\b/.test(String(options.shader))) return undefined;
    const data = options._prevOutput;
    if (data instanceof Uint8ClampedArray && data.length === input.width * input.height * 4)
      return {
        width: input.width,
        height: input.height,
        data: new Uint8Array(data.buffer, data.byteOffset, data.length),
      };
    const pixels = input.getContext("2d")!.getImageData(0, 0, input.width, input.height).data;
    return { width: input.width, height: input.height, data: new Uint8Array(pixels.buffer) };
  },
  optionTypes: {
    shader: { type: TEXT, default: examples.Wave, desc: shaderHelp },
    knob1: knob,
    knob2: knob,
    knob3: knob,
    knob4: knob,
    tint: { type: COLOR, default: [255, 120, 42, 255], desc: "First shader color" },
    tintHue: hue,
    accent: { type: COLOR, default: [43, 174, 255, 255], desc: "Second shader color" },
    accentHue: hue,
  },
});
export default {
  ...base,
  history: { prevOutput: true },
  func(input: Parameters<typeof base.func>[0], options: Record<string, unknown> = base.defaults) {
    const text = options.shader ?? examples.Wave;
    if (typeof text !== "string" || !codeAllowed({ kind: "Custom shader", text })) return input;
    if (typeof document !== "undefined" && !bundled.has(text))
      throw new Error("Custom shaders require worker support");
    try {
      return base.func(input, {
        ...options,
        shader: text,
        tint: rotateTint(options.tint ?? base.defaults.tint, options.tintHue),
        accent: rotateTint(options.accent ?? base.defaults.accent, options.accentHue),
      });
    } catch (error) {
      if (error instanceof Error && error.message === "Graphics context interrupted") throw error;
      throw new Error("Custom shader: " + shaderError(error));
    }
  },
};
