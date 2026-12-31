import { t } from "@src/i18n";
import { branchStart, withoutOff, sameTrack } from "@gyng/ditherer-filters";
import { StepPreview } from "components/ChainColumn/StepPreview";
import type { ChainEditor } from "components/ChainList/useChainEditor";
import s from "./Creative.module.css";

export function StepComparison({ editor, id }: { editor: ChainEditor; id: string }) {
  const chain = withoutOff(editor.chain, (e) => e.enabled);
  const index = chain.findIndex((e) => e.id === id);
  if (index < 0) return null;
  const step = chain[index],
    prior = chain[index - 1];
  const split = step.branch && !sameTrack(step, prior);
  const before = split
    ? step.branch?.from === "source"
      ? undefined
      : chain[branchStart(chain, index) - 1]
    : prior;
  const joined = step.branch && !sameTrack(step, chain[index + 1]);
  return (
    <div
      className={s.compare}
      role="group"
      aria-label={t("Compare {displayName}", { displayName: step.displayName })}
    >
      <div>
        {t("Before {name}", { name: step.displayName })}
        <StepPreview
          large
          name={before?.displayName ?? "input"}
          getCanvas={(size) => editor.preview.getCanvas(before?.id ?? null, size, step.id)}
        />
      </div>
      <div>
        {joined
          ? t("After branch blend")
          : t("After {displayName}", { displayName: step.displayName })}
        <StepPreview
          large
          name={step.displayName}
          getCanvas={(size) => editor.preview.getCanvas(step.id, size, before?.id ?? null)}
        />
      </div>
    </div>
  );
}
