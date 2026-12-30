import { CRT_DEGAUSS_FS, manualDegaussPulse } from "../filters/crtDegauss";
import { paletteIsIdentity } from "../palettes/backend";
import type { Pass } from "./device";
import { emitFragment } from "./emitShade";
import { textureShader } from "./texturePass";

// Use the original full-screen strip. Reconstructing its interpolated UVs
// from pixel centers can move a channel across a snapped texel boundary.
function degaussShader() {
  const source = emitFragment(
    CRT_DEGAUSS_FS,
    new Map([
      ["u_source", { text: "source", width: 4 }],
      ["u_resolution", { text: "vec2f(dims())", width: 2 }],
      ["u_age", { text: "arg(0)", width: 1 }],
      ["u_envelope", { text: "arg(1)", width: 1 }],
      ["u_warp", { text: "arg(2)", width: 1 }],
      ["u_misconvergence", { text: "arg(3)", width: 1 }],
      ["u_hueShimmer", { text: "arg(4)", width: 1 }],
      ["u_flashAmount", { text: "arg(5)", width: 1 }],
      ["u_baseWobble", { text: "vec2f(arg(6),arg(7))", width: 2 }],
      ["u_paletteLevels", { text: "256", width: 1 }],
    ]),
  );
  return source ? textureShader(source) : null;
}
let shader: ReturnType<typeof degaussShader> | undefined;

export function degaussPass(
  o: Record<string, unknown>,
  width: number,
  height: number,
  frameIndex: number,
): Pass[] | null {
  const palette = o.palette as Parameters<typeof paletteIsIdentity>[0];
  const levels = palette?.options?.levels;
  if (
    !Number.isSafeInteger(frameIndex) ||
    (o.duration !== undefined && !Number.isFinite(o.duration)) ||
    (levels !== undefined && !Number.isFinite(levels)) ||
    !paletteIsIdentity(palette)
  )
    return null;
  const pulse = manualDegaussPulse(o, width, height, frameIndex);
  if (!pulse) return null;
  const args = [
    pulse.age,
    pulse.envelope,
    pulse.warp,
    pulse.misconvergence,
    pulse.hueShimmer,
    pulse.flashAmount,
    pulse.baseWobbleX,
    pulse.baseWobbleY,
  ];
  if (!args.every((n) => typeof n === "number" && Number.isFinite(Math.fround(n)))) return null;
  if (shader === undefined) shader = degaussShader();
  return shader ? [{ args, body: "", render: shader(width, height, false) }] : null;
}
