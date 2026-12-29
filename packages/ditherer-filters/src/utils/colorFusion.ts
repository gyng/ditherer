import { renderColorRun } from "./colorPass";
import { glAvailable } from "../gl/index";
import type {
  FilterCanvas,
  ColorOperation,
  FilterDefinition,
  FilterOptionValues,
} from "../filters/types";
export interface ColorGroup {
  ops: ColorOperation[];
  round: boolean;
  displayP3?: boolean;
}
type Boundary = { mix?: unknown; area?: unknown; branch?: unknown; resolution?: number };
const plain = (e: Boundary) => !e.area && !e.branch && !e.mix && (e.resolution ?? 1) === 1;
// Resolve animated options exactly once. Keep indices for timing and history.
// A null plan defers drawing until the last operation, undefined runs normally.
export function colorRun<T extends Boundary, O extends FilterOptionValues>(
  entries: readonly T[],
  filterAt: (entry: T) => FilterDefinition | undefined,
  read: (entry: T, index: number) => O,
  opaqueInput?: () => boolean,
  displayP3 = false,
) {
  const pending = new Map<number, O>();
  const options = (i: number) => {
    const o = pending.get(i) ?? read(entries[i], i);
    pending.delete(i);
    return o;
  };
  let end = -1,
    group: ColorGroup;
  const plan = (index: number, o: O, enabled: boolean) => {
    if (index < end) return null;
    if (index === end) return group;
    if (displayP3) {
      group = {
        round: false,
        displayP3: true,
        ops: entries.map((entry, i) => {
          const v = i === index ? o : read(entry, i);
          if (i !== index) pending.set(i, v);
          return filterAt(entry)!.colorOperation!(v)!;
        }),
      };
      end = entries.length - 1;
      return index === end ? group : null;
    }
    if (!enabled || !plain(entries[index]) || index + 1 >= entries.length) return;
    const first = filterAt(entries[index])?.colorOperation?.(o);
    if (!first || !plain(entries[index + 1]) || !filterAt(entries[index + 1])?.colorOperation)
      return;
    const round = !(first.kind === "adjust" && first.highPrecision);
    // Reproducing the byte boundary is only exact on opaque inputs. The
    // worker can prove opacity at the start without reading back the GPU.
    if (round && (index !== 0 || !opaqueInput?.())) return;
    if (entries.some((e) => e.branch || e.area) || !glAvailable()) return;
    group = { ops: [], round };
    group.ops.push(first);
    for (let i = index + 1; i < Math.min(entries.length, index + 16); i++) {
      const e = entries[i],
        encode = filterAt(e)?.colorOperation;
      if (!plain(e) || !encode) break;
      const v = read(e, i);
      pending.set(i, v);
      const op = encode(v);
      if (!op || (round && op.kind === "adjust" && op.highPrecision)) break;
      group.ops.push(op);
      end = i;
    }
    return end > index ? null : undefined;
  };
  const prefix = (i: number): ColorGroup => ({
    round: group.round,
    ops: group.ops.slice(0, group.ops.length - (end - i)),
  });
  return { plan, options, prefix };
}

// Preview fallback shares the same eligibility rules and float renderer.
export function previewColorPasses(
  steps: readonly (Boundary & { filter: FilterDefinition; options: FilterOptionValues })[],
  linearize: boolean,
) {
  const colors = colorRun(
    steps,
    (step) => step.filter,
    (step) => step.options,
  );
  return (i: number, canvas: FilterCanvas) => {
    const group = colors.plan(i, colors.options(i), true);
    return group === null ? canvas : group ? renderColorRun(canvas, group, linearize) : undefined;
  };
}
