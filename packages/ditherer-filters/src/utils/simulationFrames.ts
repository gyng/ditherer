import { createEntryState } from "./entryState";
import { simulationStart } from "./simulation";

// A simulation can move between a WebGL texture and portable WebGPU
// bytes. Only a completed frame advances its age or replaces its fields.
export function simulationFrames<Target extends object>(release: (slot: number) => void) {
  type Field = Target | ArrayBuffer;
  type Growth = {
    seen: ReturnType<typeof simulationStart>["next"];
    age: number;
    previous: Field | undefined;
    current: Field;
    cached?: ArrayBuffer;
  };
  const growthOf = createEntryState<{ current?: Growth }>(
    () => ({}),
    (_, slot) => release(slot),
  );
  return function (
    options: object,
    width: number,
    height: number,
    reseed: number,
    read: () => Uint8ClampedArray | null,
    trial = false,
    available?: (texture: Target) => boolean,
  ) {
    const holder = growthOf(options);
    const last = holder.current;
    const old =
      last && available && !(last.current instanceof ArrayBuffer) && !available(last.current)
        ? undefined
        : last;
    // Reallocating a GL texture invalidates its field, but must keep the
    // same paused-picture signature as a byte-backed frame after a resize.
    const { next, restart } = simulationStart(last?.seen, options, width, height, read);
    const replay =
      trial &&
      old &&
      old.seen.entry === next.entry &&
      old.seen.frame === next.frame &&
      old.seen.width === width &&
      old.seen.height === height
        ? old
        : undefined;
    const age = replay
      ? replay.age
      : !old || restart || (reseed > 0 && old.age >= reseed)
        ? 0
        : old.age + 1;
    const previous = replay ? replay.previous : age ? old?.current : undefined;
    return {
      previous,
      comparing: (options as { _simulationTrial?: boolean })._simulationTrial === true,
      cached: !replay && previous ? old?.cached : undefined,
      expected: replay && (!age || previous) ? replay.current : undefined,
      remember(pixels: ArrayBuffer) {
        // Equal bytes can stand in for a readback on the next trial. A
        // deferred result must never replace a newer frame's concentrations.
        if (replay && holder.current === replay) replay.cached = pixels;
      },
      commit(current: Field, preserved = true) {
        if (!trial)
          holder.current = {
            seen: next,
            age,
            current,
            previous: preserved && previous ? (old?.cached ?? previous) : undefined,
          };
      },
    };
  };
}
export function sameField(a: ArrayBuffer, b: ArrayBuffer) {
  if (a.byteLength !== b.byteLength) return false;
  const left = new Uint32Array(a),
    right = new Uint32Array(b);
  for (let i = 0; i < left.length; i++) if (left[i] !== right[i]) return false;
  return true;
}
