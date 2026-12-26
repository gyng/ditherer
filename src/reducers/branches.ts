import { branchStart, sameTrack, type FilterBranch } from "@gyng/ditherer-filters";
import type { ChainEntry } from "./filters";

/** One branch in a chain, by places. */
export type BranchPlace = {
  branch: FilterBranch;
  /** The first filter that runs beside it, or its own first one. */
  start: number;
  first: number;
  last: number;
};

/** What can be set about a branch. What is undefined goes back to how it starts. */
export type BranchChange = {
  [Name in Exclude<keyof FilterBranch, "id">]?: FilterBranch[Name] | undefined;
};

type Track = Pick<ChainEntry, "area" | "branch">;

export const branchesOf = (chain: readonly Track[]): BranchPlace[] => {
  const places: BranchPlace[] = [];
  for (const [index, entry] of chain.entries()) {
    if (!entry.branch) continue;
    const before = places[places.length - 1];
    if (before?.last === index - 1 && sameTrack(chain[index - 1], entry)) before.last = index;
    else
      places.push({
        branch: entry.branch,
        start: branchStart(chain, index),
        first: index,
        last: index,
      });
  }
  return places;
};

export const withBranch = (entry: ChainEntry, branch: FilterBranch | null): ChainEntry => {
  if (entry.branch === (branch ?? undefined)) return entry;
  const next = { ...entry };
  if (branch) next.branch = branch;
  else delete next.branch;
  return next;
};

/** How many of the main line are between two places. */
const mainBetween = (chain: readonly Track[], from: number, to: number) =>
  chain.slice(from, to).filter(({ branch }) => !branch).length;

/**
 * Puts the branches in order after filters came, went or moved. A filter that is no longer next to
 * the others of its branch leaves it, and what ran beside a branch still does if it is there.
 */
export const arrangeBranches = (
  before: readonly ChainEntry[],
  chain: ChainEntry[],
): ChainEntry[] => {
  if (!chain.some(({ branch }) => branch)) return chain;
  const seen: ChainEntry[] = [];
  const joined: ChainEntry[] = [];
  for (const entry of chain) {
    const previous = joined[joined.length - 1];
    if (!entry.branch || (previous && sameTrack(previous, entry))) {
      joined.push(entry);
      continue;
    }
    if (seen.some((one) => sameTrack(one, entry))) joined.push(withBranch(entry, null));
    else {
      seen.push(entry);
      joined.push(entry);
    }
  }
  const old = branchesOf(before);
  let next = joined;
  for (const { branch, first, last } of branchesOf(joined)) {
    const was = old.find(
      (place) => place.branch.id === branch.id && before[place.first].area === joined[first].area,
    );
    const beside = was
      ? new Set(
          before
            .slice(was.start, was.first)
            .filter((entry) => !entry.branch)
            .map(({ id }) => id),
        )
      : null;
    const from = beside
      ? next.findIndex(
          (entry, index) =>
            index < first && beside.has(entry.id) && entry.area === next[first].area,
        )
      : branchStart(next, first);
    const count = from < 0 ? 0 : mainBetween(next, from, first);
    const { beside: known, ...rest } = branch;
    const kept = (known ?? 0) === count ? branch : count > 0 ? { ...rest, beside: count } : rest;
    next = next.map((entry, index) =>
      index >= first && index <= last ? withBranch(entry, kept) : entry,
    );
  }
  return next;
};

/** What a filter's track becomes where it was dropped. */
export const trackAt = (chain: readonly ChainEntry[], index: number): FilterBranch | null => {
  const [above, moved, below] = [chain[index - 1], chain[index], chain[index + 1]];
  if (above?.branch && below && sameTrack(above, below)) return above.branch;
  // Alone on its branch, it takes the branch along.
  const others = chain.filter((one) => one !== moved && sameTrack(one, moved));
  const own =
    others.length === 0 || [above, below].some((one) => one !== undefined && others.includes(one));
  return own ? (moved.branch ?? null) : null;
};

/** A branch with the lane it is drawn in, counted from 1 beside the main line. */
export type Lane = BranchPlace & { lane: number };

/** Branches that run at the same time get lanes of their own. */
export const lanesOf = (chain: readonly Track[]): Lane[] => {
  const lanes: Lane[] = [];
  for (const place of branchesOf(chain)) {
    const start = place.branch.from === "source" ? place.first : place.start;
    const taken = lanes.filter(({ last }) => last >= start).map(({ lane }) => lane);
    let lane = 1;
    while (taken.includes(lane)) lane += 1;
    lanes.push({ ...place, start, lane });
  }
  return lanes;
};
