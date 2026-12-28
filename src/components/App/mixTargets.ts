import type { ChainEntry } from "reducers/filters";
import type { AutoVizTargetOption } from "utils/autoViz";

export const filterTargets = (filter: ChainEntry["filter"]) =>
  Object.entries(filter.optionTypes || {}).filter(
    ([optionName, optionType]) =>
      !optionName.startsWith("_") &&
      optionType.type === "RANGE" &&
      (typeof optionType.visibleWhen !== "function" ||
        optionType.visibleWhen(filter.options || {})),
  );

/** Every setting of a chain that a sound can move, by connection target. */
export const mixTargets = (
  chain: Pick<ChainEntry, "id" | "displayName" | "filter" | "enabled">[],
) =>
  chain.flatMap((entry, index) =>
    filterTargets(entry.filter).map(
      ([optionName, optionType]) =>
        [
          `${entry.id}:${optionName}`,
          {
            ...optionType,
            optionName,
            filterOff: !entry.enabled,
            value: entry.filter.options?.[optionName],
            targetLabel: `${index + 1}. ${entry.displayName} / ${optionType.label || optionName}`,
          } as AutoVizTargetOption,
        ] as const,
    ),
  );

// The two scopes both move a setting. Count the other scope in the live value.
export function otherMix(
  steps: { id: string; audioMod?: ChainEntry["audioMod"] | undefined }[],
  global: ChainEntry["audioMod"] | undefined,
  id?: string,
) {
  if (id)
    return (global?.connections ?? []).flatMap((connection) =>
      connection.target.startsWith(id + ":")
        ? [
            {
              ...connection,
              target: connection.target.slice(id.length + 1),
              normalized: !!global?.normalizedMetrics?.includes(connection.metric),
            },
          ]
        : [],
    );
  return steps.flatMap((step) =>
    (step.audioMod?.connections ?? []).map((connection) => ({
      ...connection,
      target: step.id + ":" + connection.target,
      normalized: !!step.audioMod?.normalizedMetrics?.includes(connection.metric),
    })),
  );
}
