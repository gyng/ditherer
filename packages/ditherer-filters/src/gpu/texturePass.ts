import { shapeLevels } from "../utils/shape";
import type { RenderPass } from "./device";
import type { ShaderTable } from "../utils/glSinglePass";

export type TextureSteps = {
  table?: ShaderTable;
  smooth?: boolean;
  distance?: { seed: string; jump: string; mask?: string };
  field?: {
    source: string;
    scale?: number;
    /** Absolute grid dimensions for hardware attribute tables. */
    size?: readonly [number, number];
    format?: "rg8unorm" | "rgba8unorm" | "r16float" | "rgba16float";
    /** Three successive blurs, each sampling the preceding scale. */
    scales?: 1 | 3;
    // Retain the initial field across both blur passes. A single blur
    // always leaves the original available.
    retain?: boolean;
    blur?: readonly [string] | readonly [string, string];
  };
  finish?: string;
};

// Full-size input, output and the optional paint layer are RGBA8. Shape
// adds a single R16F depth channel and three RGBA16F textures (guide and
// two states) at each level. Strokes read a reduced RGBA8 direction field,
// Displace, Liquify and Liquid Glass use two R16F fields for separable blurring.
function layout(width: number, height: number, shape: boolean, steps: TextureSteps) {
  const levels = shape ? shapeLevels(width, height) : [];
  const scale = steps.field?.scale ?? 1;
  const field =
    steps.field?.size ??
    (steps.field ? ([Math.ceil(width / scale), Math.ceil(height / scale)] as const) : undefined);
  const blurred = !!steps.field?.blur;
  const format: GPUTextureFormat = steps.field?.format ?? (blurred ? "r16float" : "rgba8unorm");
  const retained = !!steps.field?.retain && steps.field.blur?.length === 2;
  const scales = steps.field?.blur?.length === 2 ? (steps.field.scales ?? 1) : 1;
  const fieldCount = scales + Number(retained) + Number(blurred);
  const fieldBytes = (format === "rgba16float" ? 8 : format === "rgba8unorm" ? 4 : 2) * fieldCount;
  const painted = !!steps.finish || !!steps.distance?.mask;
  const distance = !!steps.distance;
  const smooth = steps.smooth ?? (shape || !!field || painted);
  const bytes =
    width * height * (8 + (shape ? 2 : 0) + (painted ? 4 : 0) + (distance ? 16 : 0)) +
    (field ? fieldBytes * field[0] * field[1] : 0) +
    levels.reduce((sum, [w, h]) => sum + 24 * w * h, 0);
  const tableWidth = steps.table?.width ?? 0;
  const tableHeight = steps.table?.height ?? 0;
  return {
    width,
    height,
    levels,
    field,
    blurred,
    scales,
    retained,
    format,
    painted,
    distance,
    smooth,
    tableWidth,
    tableHeight,
    bytes: bytes + 4 * tableWidth * tableHeight,
  };
}

export type TextureLayout = ReturnType<typeof layout>;

// One program per built-in. Keep the last texture plan for each mode so
// a movie can reuse its budget and encode callback for every frame.
export function textureShader(source: string, steps: TextureSteps = {}) {
  const plans = new Map<boolean, { width: number; height: number; pass: RenderPass }>();
  return (width: number, height: number, shape: boolean): RenderPass => {
    const cached = plans.get(shape);
    if (cached?.width === width && cached.height === height) return cached.pass;
    const targets = layout(width, height, shape, steps);
    const pass: RenderPass = {
      bytes: targets.bytes,
      async prepare(device) {
        const { prepareTexture } = await import("./textureRunner");
        return prepareTexture(device, targets, source, steps);
      },
    };
    plans.set(shape, { width, height, pass });
    return pass;
  };
}
