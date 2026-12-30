import { defaults, glassField, glassSources } from "../filters/liquidGlass";
import type { FilterOptionValues } from "../filters/types";
import type { Pass } from "./device";
import { emitFragment } from "./emitShade";
import { textureShader } from "./texturePass";

// The dock, tiled and lens shapes are analytical. Only the picture-driven
// outline needs a quarter-resolution field and two separable blur passes.
function glass() {
  const inputs = new Map([
    ["u_source", { text: "source", width: 4 }],
    ["u_field", { text: "state", width: 4 }],
    ["u_sourceRes", { text: "vec2f(dims())", width: 2 }],
    ["u_res", { text: "vec2f(dims())", width: 2 }],
    ["u_shape", { text: "i32(arg(0))", width: 1 }],
    ["u_size", { text: "arg(1)", width: 1 }],
    ["u_center", { text: "vec2f(arg(2),arg(3))", width: 2 }],
    ["u_level", { text: "arg(4)", width: 1 }],
    ["u_bezel", { text: "arg(5)", width: 1 }],
    ["u_refraction", { text: "arg(6)", width: 1 }],
    ["u_frost", { text: "arg(7)", width: 1 }],
    ["u_fringe", { text: "arg(8)", width: 1 }],
    ["u_shine", { text: "arg(9)", width: 1 }],
    ["u_tint", { text: "arg(10)", width: 1 }],
    ["u_sigma", { text: "arg(13)", width: 1 }],
  ]);
  const surface = emitFragment(glassSources.glass, inputs);
  if (!surface) return null;
  const field = emitFragment(glassSources.field, inputs);
  inputs.set("u_step", { text: "vec2f(arg(11),0.0)", width: 2 });
  const x = emitFragment(glassSources.blur, inputs);
  inputs.set("u_step", { text: "vec2f(0.0,arg(12))", width: 2 });
  const y = emitFragment(glassSources.blur, inputs);
  return {
    simple: textureShader(surface, { smooth: true }),
    image:
      field && x && y
        ? textureShader(surface, {
            smooth: true,
            field: { source: field, scale: glassSources.scale, blur: [x, y] },
          })
        : null,
  };
}

let shaders: ReturnType<typeof glass> | undefined;
export function liquidGlass(
  options: FilterOptionValues,
  width: number,
  height: number,
): Pass[] | null {
  const o = { ...defaults, ...options };
  if (
    typeof o.shape !== "string" ||
    !Object.prototype.hasOwnProperty.call(glassSources.shapes, o.shape)
  )
    return null;
  const args = [
    glassSources.shapes[o.shape],
    o.size,
    o.x,
    1 - o.y,
    o.level,
    o.bezel,
    o.refraction,
    o.frost,
    o.fringe,
    o.shine,
    o.tint,
  ];
  const image = o.shape === "IMAGE";
  if (image) {
    const { stepX, stepY, sigma } = glassField(width, height, o.smoothness);
    args.push(stepX, stepY, sigma);
  }
  if (!args.every((v) => typeof v === "number" && Number.isFinite(Math.fround(v)))) return null;
  if (shaders === undefined) shaders = glass();
  const render = image ? shaders?.image : shaders?.simple;
  return render ? [{ args, body: "", render: render(width, height, false) }] : null;
}
