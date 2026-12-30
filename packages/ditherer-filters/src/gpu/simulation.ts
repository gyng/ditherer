import type { Stage } from "./device";
import type { WorkerFilterRequest } from "../workers/types";
import { reactionFrame, readField } from "../filters/reactionState";
import { fluidFrame, readFluid } from "../filters/fluidState";
import { sameField } from "../utils/simulationFrames";

// A matching picture is insufficient. Compare the underlying simulation
// before accepting the candidate, as a single bit can grow over time.
export function bindSimulation(req: WorkerFilterRequest, stage: Stage, trial: boolean) {
  const { index, snapshot } = stage;
  if (!snapshot) return null;
  const e = req.chain[index];
  const fluid = e.filterName === "Stable Fluids";
  const frame = fluid ? fluidFrame : reactionFrame;
  const turn = frame(
    {
      _chainIndex: e.place ?? index,
      _chainEntryId: e.id,
      _frameIndex: req.frameIndex,
      _isAnimating: req.isAnimating,
    },
    req.width,
    req.height,
    fluid ? 0 : Number(e.options?.reseed ?? 0),
    () => new Uint8ClampedArray(req.imageData),
    trial,
  );
  if (trial && !turn.expected) return null;
  const read = (source: NonNullable<typeof turn.previous>) => {
    if (source instanceof ArrayBuffer) return source;
    return "dens" in source ? readFluid(source) : readField(source);
  };
  if (turn.previous) {
    const prior = turn.cached ?? read(turn.previous);
    if (!prior) return null;
    snapshot.previous = prior;
    if (fluid) stage.passes[0].args[0] = 1;
    else stage.passes.shift();
  }
  return () => {
    if (!snapshot.next) return false;
    if (trial) {
      const reference = turn.expected && read(turn.expected);
      if (!reference || !sameField(reference, snapshot.next)) return false;
      turn.remember(snapshot.next);
    } else turn.commit(snapshot.next);
    return true;
  };
}
