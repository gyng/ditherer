import { MacroControls } from "../App/MacroControls";
import type { Look } from "@src/live/looks";
import type { LiveSession } from "@src/live/session";
import type { MixEdit } from "@src/live/mappings";
import { AudioMixer } from "../App/AudioMixer";
import { filterTargets, mixTargets, otherMix } from "../App/mixTargets";

/** Edit the deck's copy. Never dispatch an editor action or write project MIDI links. */
export function ShowMixer({
  live,
  look,
  step,
}: {
  live: LiveSession;
  look: Look;
  step: Look["steps"][number] | undefined;
}) {
  const mix = step ? step.audioMod : look.global;
  const targets = mixTargets(look.steps.map((s) => ({ ...s, displayName: s.name })));
  const change = (changes: MixEdit["changes"]) => {
    if (live.active()) live.cue({ action: "mix", entry: step?.id ?? null, changes });
  };
  return (
    <AudioMixer
      macros={<MacroControls live={live} />}
      channel="chain"
      connections={mix?.connections ?? []}
      normalizedMetrics={mix?.normalizedMetrics ?? []}
      otherMix={otherMix(look.steps, look.global, step?.id)}
      rangeOptions={step ? filterTargets(step.filter) : targets}
      optionValues={
        step
          ? (step.filter.options ?? {})
          : Object.fromEntries(targets.map(([key, option]) => [key, option.value]))
      }
      onConnectionsChange={(connections) => change({ connections })}
      onNormalizedMetricsChange={(normalizedMetrics) => change({ normalizedMetrics })}
    />
  );
}
