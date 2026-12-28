import type { AudioVizMetric, EntryAudioModulation } from "utils/audioVizBridge";
import type { Look } from "./looks";

/** A person can replace several connections at once from Mixer. */
export type MixEdit = {
  action: "mix";
  entry: string | null;
  changes: Partial<EntryAudioModulation>;
};

export function editMix(look: Look, { entry, changes }: MixEdit): Look {
  const step = entry === null ? null : look.steps.find((s) => s.id === entry);
  if (step === undefined) throw new Error("The filter is no longer playing.");
  const previous = step ? step.audioMod : look.global;
  const connections = changes.connections ?? previous?.connections ?? [];
  const normalizedMetrics = changes.normalizedMetrics ?? previous?.normalizedMetrics ?? [];
  const mix =
    connections.length || normalizedMetrics.length ? { connections, normalizedMetrics } : null;
  if (!step) return { ...look, global: mix };
  return { ...look, steps: look.steps.map((s) => (s === step ? { ...s, audioMod: mix } : s)) };
}

export type Mapping = {
  action: "mapping";
  operation: "add" | "change" | "remove";
  index: number;
  option: string;
  signal: AudioVizMetric;
  scope?: "filter" | "chain";
  weight?: number;
  muted?: boolean;
  normalized?: boolean;
};

function ranges(step: Look["steps"][number]) {
  return Object.entries(step.filter.optionTypes ?? {})
    .filter(([name, option]) => !name.startsWith("_") && option.type === "RANGE")
    .map(([name]) => name);
}
export function listMappings(look: Look) {
  const targets = look.steps.map((step, index) => ({
    index,
    name: step.name,
    options: ranges(step),
  }));
  const connections = look.steps.flatMap((step, index) =>
    (["chain", "filter"] as const).flatMap((scope) => {
      const mix = scope === "chain" ? look.global : step.audioMod;
      const prefix = scope === "chain" ? step.id + ":" : "";
      return (mix?.connections ?? []).flatMap(({ metric, target, weight, muted }) => {
        if (!target.startsWith(prefix)) return [];
        return [
          {
            scope,
            index,
            option: target.slice(prefix.length),
            signal: metric,
            weight,
            muted: !!muted,
            normalized: !!mix?.normalizedMetrics?.includes(metric),
          },
        ];
      });
    }),
  );
  return { targets, connections };
}

export function changeMapping(look: Look, r: Mapping): Look {
  const step = look.steps[r.index];
  if (!step || !ranges(step).includes(r.option))
    throw new Error("Choose a range from liveState with mappings");
  const local = r.scope === "filter";
  const target = local ? r.option : step.id + ":" + r.option;
  const original = local ? step.audioMod : look.global;
  const connections = original?.connections.slice() ?? [];
  const index = connections.findIndex((c) => c.metric === r.signal && c.target === target);
  if (r.operation === "add" && index >= 0) throw new Error("Mapping already exists");
  if (r.operation !== "add" && index < 0) throw new Error("No such mapping");
  const normalized = new Set(original?.normalizedMetrics);
  if (r.normalized === true) normalized.add(r.signal);
  if (r.normalized === false) normalized.delete(r.signal);
  if (r.operation === "remove") connections.splice(index, 1);
  else {
    const previous = connections[index];
    connections[index < 0 ? connections.length : index] = {
      metric: r.signal,
      target,
      weight: r.weight ?? previous?.weight ?? 0.5,
      muted: r.muted ?? previous?.muted ?? false,
    };
  }
  return editMix(look, {
    action: "mix",
    entry: local ? step.id : null,
    changes: { connections, normalizedMetrics: [...normalized] },
  });
}
