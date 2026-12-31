import { t } from "@src/i18n";
import { useLayoutEffect, useRef, useState } from "react";
import type { ChainEditor } from "components/ChainList/useChainEditor";
import { FilterPicker } from "components/FilterPicker";
import { Button, IconButton, Popover, SortGrip, useSortable } from "@src/ui";
import { cx } from "@src/ui/cx";
import s from "./styles.module.css";

type FocusTarget = { entryId: string; part: "up" | "down" | "remove" } | "add";

/** The chain without its settings, for changing it while a panel covers the chain column. */
export const ChainPopover = ({ editor }: { editor: ChainEditor }) => {
  const { chain, isEmpty, isFull } = editor;
  const [announcement, setAnnouncement] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  // The pressed button can be gone, or disabled, once the next chain renders.
  const focusRef = useRef<FocusTarget | null>(null);

  useLayoutEffect(() => {
    const target = focusRef.current;
    if (!target) return;
    focusRef.current = null;
    if (target === "add") {
      addRef.current?.focus();
      return;
    }
    rootRef.current
      ?.querySelector<HTMLElement>(
        `[data-entry="${CSS.escape(target.entryId)}"] [data-act="${target.part}"]`,
      )
      ?.focus();
  }, [chain]);

  const announceMove = (from: number, to: number) =>
    setAnnouncement(
      t("{displayName} moved to {value} of {length}.", {
        displayName: chain[from].displayName,
        value: to + 1,
        length: chain.length,
      }),
    );

  const sortable = useSortable(
    chain.map((entry) => entry.id),
    (from, to) => {
      announceMove(from, to);
      editor.move(from, to);
    },
  );

  const move = (from: number, to: number) => {
    const atEnd = to === 0 || to === chain.length - 1;
    const back = to < from ? "down" : "up";
    const same = to < from ? "up" : "down";
    focusRef.current = { entryId: chain[from].id, part: atEnd ? back : same };
    announceMove(from, to);
    editor.move(from, to);
  };

  const remove = (index: number) => {
    const next = chain[index + 1] ?? chain[index - 1];
    focusRef.current = next ? { entryId: next.id, part: "remove" } : "add";
    setAnnouncement(t("{labelOf} removed.", { labelOf: labelOf(index) }));
    editor.remove(chain[index].id);
  };

  /** Tells repeats of one filter apart. */
  const labelOf = (index: number) => {
    const name = chain[index].displayName;
    return chain.filter((entry) => entry.displayName === name).length > 1
      ? `${name}, ${index + 1}`
      : name;
  };

  return (
    <Popover label={t("Filters")} side="top" trigger={<Button>{t("Filters")}</Button>}>
      <div ref={rootRef} className={s.root}>
        {isEmpty ? (
          <p className={s.note}>{t("No filters yet.")}</p>
        ) : (
          <ol ref={sortable.listRef} className={s.list} aria-label={t("Filters in the chain")}>
            {chain.map(({ id, displayName: name, enabled }, index) => (
              <li
                key={id}
                className={cx(sortable.itemClassName, s.row)}
                data-entry={id}
                data-off={!enabled}
              >
                <div className={s.handle} {...sortable.handleProps(index)}>
                  <SortGrip />
                  <span className={s.name}>
                    {index + 1}. {name}
                  </span>
                </div>
                <IconButton
                  icon="up"
                  tip={t("Move up")}
                  label={t("Move {labelOf} up", { labelOf: labelOf(index) })}
                  data-act="up"
                  disabled={index === 0}
                  onClick={() => move(index, index - 1)}
                />
                <IconButton
                  icon="down"
                  tip={t("Move down")}
                  label={t("Move {labelOf} down", { labelOf: labelOf(index) })}
                  data-act="down"
                  disabled={index === chain.length - 1}
                  onClick={() => move(index, index + 1)}
                />
                <IconButton
                  icon={enabled ? "eye" : "eyeOff"}
                  tip={enabled ? t("Turn off") : t("Turn on")}
                  label={
                    enabled
                      ? t("Turn off {name}", { name: labelOf(index) })
                      : t("Turn on {name}", { name: labelOf(index) })
                  }
                  onClick={() => editor.toggle(id)}
                />
                <IconButton
                  icon="close"
                  tip={t("Remove")}
                  label={t("Remove {labelOf}", { labelOf: labelOf(index) })}
                  data-act="remove"
                  onClick={() => remove(index)}
                />
              </li>
            ))}
          </ol>
        )}
        <FilterPicker
          label={t("Add a filter")}
          restoreFocus={() =>
            // The last filter that fits disables the button focus would return to.
            addRef.current?.disabled
              ? (rootRef.current?.querySelector<HTMLElement>('li:last-child [data-act="remove"]') ??
                null)
              : null
          }
          onSelect={(choice) => {
            setAnnouncement(t("{displayName} added.", { displayName: choice.displayName }));
            editor.add(choice);
          }}
          trigger={
            <Button ref={addRef} className={s.add} disabled={isFull}>
              {t("Add a filter")}
            </Button>
          }
        />
        {isFull ? (
          <p className={s.note}>
            {t("{maxLength} filters is the most a chain can hold.", {
              maxLength: editor.maxLength,
            })}
          </p>
        ) : null}
        <div className={s.srOnly} aria-live="polite">
          {announcement}
        </div>
      </div>
    </Popover>
  );
};
