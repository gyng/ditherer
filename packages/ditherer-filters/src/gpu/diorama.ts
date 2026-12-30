import { DIORAMA_FS, defaults, dioramaSample } from "../filters/pathTracedDiorama";
import type { FilterOptionValues } from "../filters/types";
import { uniformSlots } from "../utils/fragmentFilter";
import type { WorkerFilterRequest } from "../workers/types";
import type { Stage } from "./device";
import { material } from "./fixedMaterials";
import { afterDraw } from "./pending";

const draw = material({
  source: DIORAMA_FS,
  smooth: true,
  slots: uniformSlots(DIORAMA_FS),
  uniforms(options, frame) {
    const o = { ...defaults, ...options };
    return {
      u_seed: frame % 509,
      u_count: Number(options.count),
      u_hasHistory: Number(options.haveHistory),
      u_aperture: o.aperture,
      u_focus: o.focus,
      u_lightSize: o.lightSize,
      u_bounces: o.bounces,
      u_roughness: o.roughness,
      u_exposure: o.exposure,
      u_yaw: o.yaw,
      u_pitch: o.pitch,
      u_objects: o.objects,
      u_roomColor: [o.roomColor[0], o.roomColor[1], o.roomColor[2]],
    };
  },
});

export function dioramaPass(
  req: WorkerFilterRequest,
  index: number,
  options: FilterOptionValues,
): Stage | null {
  const { id, place } = req.chain[index];
  const { width, height, frameIndex } = req;
  const previous = req.prevOutputs[id];
  const output =
    frameIndex > 0 && previous?.byteLength === width * height * 4 ? previous : undefined;
  const haveHistory = !!output;
  const o = { ...defaults, ...options, _hasVideoInput: !!req.hasVideoInput };
  if (!Array.isArray(o.roomColor)) return null;
  const { count, commit } = dioramaSample(o, place ?? index, haveHistory);
  const passes = draw({ ...options, count, haveHistory }, width, height, frameIndex);
  if (!passes || count < 1) return null;
  const stage = { index, history: { id, input: undefined, needsInput: false, output }, passes };
  return afterDraw(stage, commit);
}
