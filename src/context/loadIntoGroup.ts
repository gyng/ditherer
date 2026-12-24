import type { ChainEntry } from "reducers/filters";
import type { EntryAudioModulation } from "utils/audioVizBridge";
import { deserializeAudioModulation } from "./serializeState";
import { isShareStateV2, type SerializedFilterState } from "./shareStateTypes";

/** Loading a look replaces one group of filters. These are the ones that stay. */
export const filtersThatStay = (
  { chain, activeIndex }: { chain: ChainEntry[]; activeIndex: number },
  data: SerializedFilterState,
) =>
  isShareStateV2(data) && data.y
    ? []
    : chain.filter(({ area }) => area !== chain[activeIndex]?.area);

/**
 * Gives filters new ids where one that stays has the same, as when a look is loaded into two
 * areas, and lets the sounds of the look follow them.
 */
export const withFreeIds = (
  data: SerializedFilterState,
  staying: ChainEntry[],
): SerializedFilterState => {
  if (!isShareStateV2(data) || staying.length === 0) return data;
  const taken = new Set(staying.map(({ id }) => id));
  const renamed = new Map<string, string>();
  const chain = data.chain.map((entry) => {
    if (typeof entry?.i !== "string" || !taken.has(entry.i)) return entry;
    const id = renamed.get(entry.i) ?? crypto.randomUUID();
    renamed.set(entry.i, id);
    return { ...entry, i: id };
  });
  const mix = data.av?.chain?.m;
  if (renamed.size === 0) return data;
  if (!mix || !Array.isArray(mix.c)) return { ...data, chain };
  const c = mix.c.map((connection) => {
    const end = connection?.o?.indexOf?.(":") ?? -1;
    const id = end < 0 ? undefined : renamed.get(connection.o.slice(0, end));
    return id ? { ...connection, o: id + connection.o.slice(end) } : connection;
  });
  return { ...data, chain, av: { ...data.av, chain: { m: { ...mix, c } } } };
};

/** The sounds of a look, beside those of the filters that stay. */
export const mixBeside = (
  data: SerializedFilterState,
  staying: ChainEntry[],
  current: EntryAudioModulation | null,
): EntryAudioModulation | null => {
  const loaded = deserializeAudioModulation(isShareStateV2(data) ? data.av?.chain?.m : undefined);
  const isStaying = (target: string) => staying.some(({ id }) => target.startsWith(`${id}:`));
  const kept = (current?.connections ?? []).filter(({ target }) => isStaying(target));
  const added = (loaded?.connections ?? []).filter(({ target }) => !isStaying(target));
  if (kept.length + added.length === 0) return null;
  const connections = [...kept, ...added];
  const metrics = new Set(connections.map(({ metric }) => metric));
  const normalized = [...(current?.normalizedMetrics ?? []), ...(loaded?.normalizedMetrics ?? [])];
  return {
    connections,
    normalizedMetrics: [...new Set(normalized)].filter((metric) => metrics.has(metric)),
  };
};
