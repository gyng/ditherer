import { archivedFilters, filterList, type FilterListEntry } from "@gyng/ditherer-filters";

/** Whatever is kept names a filter by its `id`. The shown name can change at any time. */
const entries = [...filterList, ...archivedFilters];
export const filterById = new Map(entries.map((entry) => [entry.id, entry]));
const byName = new Map(entries.map((entry) => [entry.displayName, entry]));

/** What was kept by a name that has gone to another filter or is no longer used. */
const FORMER: Record<string, string> = {
  Risograph: "risograph-legacy",
  "Risograph (multi-layer)": "risograph",
};

export const filterIdOf = (shownName: string) => byName.get(shownName)?.id ?? shownName;

/** The filter for an id, or for a name kept before there were ids. */
export const keptFilter = (kept: string) =>
  filterById.get(kept) ?? filterById.get(FORMER[kept] ?? "") ?? byName.get(kept);

type SavedStep = { f?: unknown; n: string; d?: string | undefined };
/** The name to show for a saved step: `f` is its id, and older ones have only the others. */
export const savedStepName = ({ f, n, d }: SavedStep) =>
  (typeof f === "string" ? filterById.get(f) : undefined)?.displayName ??
  (d === undefined || d === n
    ? (keptFilter(n)?.displayName ?? n)
    : // One with a title of its own keeps that.
      keptFilter(d)?.filter.name === n
      ? keptFilter(d)!.displayName
      : d);

/** A saved step as it is written now, to compare it with a newer one. */
const withFilterId = (step: SavedStep | null) => {
  if (!step || typeof step !== "object") return step;
  const id = filterIdOf(savedStepName(step));
  const known = filterById.has(id);
  const own = { ...step };
  delete own.f;
  delete own.d;
  return { ...own, ...(known ? { f: id } : { d: step.d }) };
};

/** The filter for what an agent wrote: an id, a name, or a name from before. */
export const askedFilter = (asked: string, among: readonly FilterListEntry[] = entries) => {
  const wanted = asked.trim().toLowerCase();
  const former = Object.keys(FORMER).find((name) => name.toLowerCase() === wanted);
  return (
    among.find(({ id }) => id === wanted) ??
    among.find(({ displayName }) => displayName.toLowerCase() === wanted) ??
    (former ? among.find(({ id }) => id === FORMER[former]) : undefined)
  );
};

/** Work from before filters had ids is the same once it has them. */
const comparable = (json: string) => {
  const project = JSON.parse(json);
  return JSON.stringify(
    Array.isArray(project?.chain)
      ? { ...project, chain: project.chain.map(withFilterId) }
      : project,
  );
};
export const isSameProject = (one: string, other: string) =>
  one === other || comparable(one) === comparable(other);
