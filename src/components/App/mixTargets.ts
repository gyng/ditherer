import type { ChainEntry } from "reducers/filters";
import type { AutoVizTargetOption } from "utils/autoViz";

/** Every setting of a chain that a sound can move, by connection target. */
export const mixTargets = (
  chain: Pick<ChainEntry, "id" | "displayName" | "filter" | "enabled">[],
) =>
  chain.flatMap((entry, index) =>
    Object.entries(entry.filter.optionTypes || {})
      .filter(
        ([optionName, optionType]) =>
          !optionName.startsWith("_") &&
          optionType.type === "RANGE" &&
          (typeof optionType.visibleWhen !== "function" ||
            optionType.visibleWhen(entry.filter.options || {})),
      )
      .map(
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
