import type { Stage, RenderPass } from "./device";
import type { FilterOptionValues } from "../filters/types";
import type { WorkerFilterRequest } from "../workers/types";

const prepare: RenderPass["prepare"] = async (...params) =>
  (await import("./fluidKernel")).prepare(...params);

export function fluidStage(
  req: WorkerFilterRequest,
  index: number,
  o: FilterOptionValues,
): Stage | null {
  const n = req.width * req.height;
  if (index || n > 4 * 1024 * 1024) return null;
  const steps = Number(o.steps),
    pressure = Number(o.pressureIterations);
  const dt = Number(o.dt),
    viscosity = Number(o.viscosity),
    forcing = Number(o.forcing),
    amount = Number(o.amount);
  const mode = ["OVERLAY", "FIELD", "SMOKE"].indexOf(String(o.mode));
  if (
    !Number.isInteger(steps) ||
    steps < 1 ||
    steps > 20 ||
    !Number.isInteger(pressure) ||
    pressure < 0 ||
    pressure > 40 ||
    dt < 0.1 ||
    dt > 8 ||
    viscosity < 0 ||
    viscosity > 0.2 ||
    forcing < 0 ||
    forcing > 40 ||
    amount < 0 ||
    amount > 1 ||
    mode === -1
  )
    return null;
  const render: RenderPass = {
    bytes: 16 * n,
    prepare,
  };
  return {
    index,
    snapshot: { bytes: 8 * n, scratch: 0 },
    passes: [
      { body: "", args: [0, dt, viscosity, forcing, amount, mode, steps, pressure], render },
    ],
  };
}
