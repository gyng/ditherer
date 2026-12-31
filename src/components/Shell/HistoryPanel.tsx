import { t, useLanguage } from "@src/i18n";
import { useEffect, useMemo, useRef } from "react";
import type { ShellApp } from "./types";
import s from "./HistoryPanel.module.css";

/** Every step that undo has. Press one to go back to it, or forward again. */
export const HistoryPanel = ({ history }: { history: ShellApp["history"] }) => {
  const { read, version } = history;
  const language = useLanguage();
  // `version` stands for what `read` finds.
  const { steps, current } = useMemo(
    () => (version >= 0 ? read() : { steps: [], current: -1 }),
    [read, version, language],
  );
  const listRef = useRef<HTMLOListElement>(null);
  useEffect(() => {
    listRef.current?.querySelector('[aria-current="step"]')?.scrollIntoView?.({ block: "nearest" });
  }, [current, steps.length]);
  return (
    <ol ref={listRef} className={s.steps} aria-label={t("Steps##of the undo history")}>
      {steps.map((label, index) => (
        <li key={index}>
          <button
            type="button"
            className={s.step}
            data-undone={index > current}
            aria-current={index === current ? "step" : undefined}
            onClick={() => history.goTo(index)}
          >
            <span className={s.dot} aria-hidden="true" />
            <span className={s.label}>{label}</span>
          </button>
        </li>
      ))}
    </ol>
  );
};
