import type { Stage } from "./device";

// Planning is speculative. Keep the state transition separate from the
// serializable pass and discard it along with any failed or trial plan.
type Commit = (frames: ArrayBuffer[]) => void;
const pending = new WeakMap<Stage, Commit>();

export function afterDraw(stage: Stage, commit: Commit): Stage {
  pending.set(stage, commit);
  return stage;
}

export const pendingCommit = (stage: Stage) => pending.get(stage);
