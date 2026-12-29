import { branchesOf } from "reducers/branches";
import type { FilterBranch } from "@gyng/ditherer-filters";
// A suspended branch needs both the current main picture and the earlier
// split. The worker's single source channel can carry one such split.
export function resumeBranch<T extends { id: string; branch?: FilterBranch; area?: string }, C>(
  chain: T[],
  index: number,
  lookup: (id: string) => C | null,
) {
  const crossing = branchesOf(chain).filter(
    (b) => b.first > index && b.start <= index && b.branch.from !== "source",
  );
  if (!crossing.length) return { steps: chain, base: null };
  const start = crossing[0].start;
  if (
    crossing.some((b) => b.start !== start) ||
    chain.slice(index + 1).some((e) => e.area || (start > 0 && e.branch?.from === "source"))
  )
    return null;
  const base = start ? lookup(chain[start - 1].id) : null;
  if (start && !base) return null;
  return {
    steps: chain.map((entry, i) =>
      crossing.some(({ first, last }) => i >= first && i <= last)
        ? { ...entry, branch: { id: entry.branch!.id, ...entry.branch, from: "source" as const } }
        : entry,
    ),
    base,
  };
}
