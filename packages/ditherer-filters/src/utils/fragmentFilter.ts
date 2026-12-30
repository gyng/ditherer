import type { FilterCanvas, FilterOptionValues } from "../filters/types";
import { applyPalettePassToCanvas, paletteIsIdentity } from "../palettes/backend";
import { renderGLSinglePass } from "./glSinglePass";
import { logFilterBackend } from "./index";
import { SURFACE } from "./shape";

type Uniforms = Record<string, number | [number, number] | [number, number, number]>;
type Fragment<T> = {
  source: string;
  smooth?: boolean;
  shape?: boolean;
  previousOutput?: (frame: number, animating: boolean, options: FilterOptionValues) => boolean;
  uniforms: (
    options: T,
    frame: number,
    width: number,
    height: number,
    previous?: boolean,
  ) => Uniforms;
};

type Slot = { id: string; type: string; width: number };
const sources = new WeakMap<object, Fragment<FilterOptionValues> & { slots: Slot[] }>();
export const fragmentSource = (fn: object) => sources.get(fn);

export function uniformSlots(source: string) {
  // The declarations fix the argument offsets in both renderers. Never
  // infer a vector width or integer type from serialized values.
  const slots: Slot[] = [];
  for (const [, type, id] of source.matchAll(
    /\buniform\s+(bool|int|uint|float|vec2|vec3)\s+(\w+)\s*;/g,
  )) {
    if (id === "u_res" || id === "u_hasShape") continue;
    slots.push({ id, type, width: type === "vec3" ? 3 : type === "vec2" ? 2 : 1 });
  }
  return slots;
}

// One declaration of the source and uniforms drives both renderers. Only
// these registered, source-backed filters can share the fragment path.
export function fragmentFilter<T extends FilterOptionValues>({
  name,
  key,
  defaults,
  source,
  smooth = false,
  shape = false,
  previousOutput,
  uniforms,
  details,
  unavailable,
}: Fragment<T> & {
  name: string;
  key: string;
  defaults: T;
  details: (options: T, values: Uniforms) => string;
  unavailable?: (width: number, height: number) => FilterCanvas;
}) {
  const slots = uniformSlots(source);
  const uniformNames = slots.map((slot) => slot.id);
  if (previousOutput) uniformNames.push("u_history");
  const func = (input: FilterCanvas, given: T = defaults) => {
    const { width, height } = input;
    if (width < 1 || height < 1) return input;
    const options = { ...defaults, ...given };
    const frame = Number(options._frameIndex ?? 0);
    const previous = options._prevOutput;
    const useHistory =
      !!previousOutput?.(frame, options._isAnimating !== false, options) &&
      previous instanceof Uint8ClampedArray &&
      previous.length === width * height * 4;
    const values = uniforms(options, frame, width, height, useHistory);
    const rendered = renderGLSinglePass({
      source: input,
      width,
      height,
      key,
      fragmentShader: source,
      previous: useHistory ? previous : previousOutput ? null : undefined,
      smooth,
      shape: shape && options.surface === SURFACE.SHAPE,
      uniformNames,
      setUniforms(gl, locations) {
        for (const { id, width, type } of slots) {
          const value = values[id];
          const at = locations[id] ?? null;
          if (width > 1 && Array.isArray(value)) {
            if (width === 2) gl.uniform2f(at, value[0], value[1]);
            else gl.uniform3f(at, value[0], value[1], value[2] ?? 0);
          } else if (type === "int" || type === "bool") gl.uniform1i(at, Number(value));
          else if (type === "uint") gl.uniform1ui(at, Number(value));
          else gl.uniform1f(at, Number(value));
        }
      },
    });
    if (!rendered) return unavailable?.(width, height) ?? input;
    const palette = ("palette" in defaults ? options.palette : undefined) as Parameters<
      typeof paletteIsIdentity
    >[0];
    const identity = paletteIsIdentity(palette);
    logFilterBackend(name, "WebGL2", details(options, values) + (identity ? "" : "+palettePass"));
    return identity
      ? rendered
      : (applyPalettePassToCanvas(rendered, width, height, palette) ?? rendered);
  };
  sources.set(func, {
    source,
    smooth,
    shape,
    slots,
    ...(previousOutput ? { previousOutput } : {}),
    uniforms: (options, frame, width, height, previous) =>
      uniforms(options as T, frame, width, height, previous),
  });
  return func;
}
