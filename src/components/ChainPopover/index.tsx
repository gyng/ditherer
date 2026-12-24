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
    setAnnouncement(`${chain[from].displayName} moved to ${to + 1} of ${chain.length}.`);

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
    setAnnouncement(`${labelOf(index)} removed.`);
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
    <Popover label="Filters" side="top" trigger={<Button>Filters</Button>}>
      <div ref={rootRef} className={s.root}>
        {isEmpty ? (
          <p className={s.note}>No filters yet.</p>
        ) : (
          <ol ref={sortable.listRef} className={s.list} aria-label="Filters in the chain">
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
                  tip="Move up"
                  label={`Move ${labelOf(index)} up`}
                  data-act="up"
                  disabled={index === 0}
                  onClick={() => move(index, index - 1)}
                />
                <IconButton
                  icon="down"
                  tip="Move down"
                  label={`Move ${labelOf(index)} down`}
                  data-act="down"
                  disabled={index === chain.length - 1}
                  onClick={() => move(index, index + 1)}
                />
                <IconButton
                  icon={enabled ? "eye" : "eyeOff"}
                  tip={enabled ? "Turn off" : "Turn on"}
                  label={`Turn ${enabled ? "off" : "on"} ${labelOf(index)}`}
                  onClick={() => editor.toggle(id)}
                />
                <IconButton
                  icon="close"
                  tip="Remove"
                  label={`Remove ${labelOf(index)}`}
                  data-act="remove"
                  onClick={() => remove(index)}
                />
              </li>
            ))}
          </ol>
        )}
        <FilterPicker
          label="Add a filter"
          restoreFocus={() =>
            // The last filter that fits disables the button focus would return to.
            addRef.current?.disabled
              ? (rootRef.current?.querySelector<HTMLElement>('li:last-child [data-act="remove"]') ??
                null)
              : null
          }
          onSelect={(choice) => {
            setAnnouncement(`${choice.displayName} added.`);
            editor.add(choice);
          }}
          trigger={
            <Button ref={addRef} className={s.add} disabled={isFull}>
              Add a filter
            </Button>
          }
        />
        {isFull ? (
          <p className={s.note}>{editor.maxLength} filters is the most a chain can hold.</p>
        ) : null}
        <div className={s.srOnly} aria-live="polite">
          {announcement}
        </div>
      </div>
    </Popover>
  );
};
