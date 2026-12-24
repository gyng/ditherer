import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  memo,
  type KeyboardEvent,
  type CSSProperties,
} from "react";
import type { ChainEditor } from "components/ChainList/useChainEditor";
import type { StepTime } from "reducers/filters";
import { setTipPicture } from "@src/ui/Tooltip";
import { FilterPicker } from "components/FilterPicker";
import {
  Button,
  Glitch,
  Menu,
  MenuChoice,
  MenuItem,
  MenuSeparator,
  SortGrip,
  ContextMenu,
  useContextMenu,
  useSortable,
} from "@src/ui";
import { cx } from "@src/ui/cx";
import { Caret } from "@src/ui/Caret";
import { Icon } from "@src/ui/Icon";
import { IconButton } from "@src/ui/IconButton";
import { randomFilter } from "components/filterCatalog";
import { glAvailable } from "@gyng/ditherer-filters";
import { FilterControls } from "@src/ui/controls";
import { resolutionChoices } from "./resolutionChoices";
import { MixControls } from "./MixControls";
import { StepPreview } from "./StepPreview";
import type { Resolutions } from "utils/adaptiveResolution";
import { useSettle } from "./useSettle";
import { withViewTransition } from "@src/ui/viewTransition";
import { FEATURED_PRESETS } from "components/ChainList/presets";
import s from "./styles.module.css";

type ChainColumnProps = {
  editor: ChainEditor;
  onOpenAudio: (entryId: string) => void;
  /** Opens the looks, searched for a filter's name unless it is empty. */
  onFindLooks: (filterName: string) => void;
  /** What each filter that is on last took. */
  stepTimes: StepTime[] | null;
  /** Puts those times beside the names. */
  showTimings: boolean;
  /** The one that slows the video, by its place among the filters that are on. */
  slowStep: { place: number | null; ms: number };
  /** What filters that are on Auto work at. */
  autoResolutions: Resolutions;
};

const backendTag = (backend: string) =>
  /webgl/i.test(backend) ? "GL" : /wasm/i.test(backend) ? "WASM" : null;

const formatMs = (ms: number) => (ms < 1 ? "<1 ms" : `${ms.toFixed(0)} ms`);

const StepTiming = ({ ms, backend }: StepTime) => (
  <span className={s.timing} data-tip={backend}>
    {[formatMs(ms), backend && backendTag(backend)].filter(Boolean).join(" ")}
  </span>
);

/** Ref that marks an element while its entry animation runs. */
const enter = (node: HTMLElement | null) => {
  if (!node) return;
  node.dataset.entering = "";
  const done = (event: Event) => {
    if (event.target === node) delete node.dataset.entering;
  };
  node.addEventListener("animationend", done);
  node.addEventListener("animationcancel", done);
};

/** The chain: one row per filter, with the active one's settings in place. */
export const ChainColumn = memo(function ChainColumn({
  editor,
  onOpenAudio,
  onFindLooks,
  stepTimes,
  showTimings,
  slowStep,
  autoResolutions,
}: ChainColumnProps) {
  const { chain, activeEntry, activeIndex, preview } = editor;
  const id = useId();
  const [collapsedId, setCollapsedId] = useState<string | null>(null);
  const openId = activeEntry?.id === collapsedId ? null : activeEntry?.id;
  const columnRef = useSettle(
    [...chain.map((entry) => `${entry.id} ${entry.displayName}`), openId].join(),
  );
  const [replacingId, setReplacingId] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const nameRefs = useRef(new Map<string, HTMLButtonElement>());
  const addRef = useRef<HTMLButtonElement>(null);
  const addedRef = useRef(false);
  // Pressing the open picker's name closes it, so the click must not reopen it.
  const pressClosesPickerRef = useRef(false);
  // The picker's close handler outlives the render that created it.
  const activeIdRef = useRef<string | undefined>(undefined);
  // The row to focus once the next chain renders, "active" for the open one, or "add" for the Add button.
  const pendingFocusRef = useRef<string | null>(null);

  const focusRow = (entryId: string | undefined) =>
    ((entryId && nameRefs.current.get(entryId)) || addRef.current)?.focus();

  useLayoutEffect(() => {
    activeIdRef.current = activeEntry?.id;
  });

  useLayoutEffect(() => {
    if (pendingFocusRef.current === null) return;
    const target = pendingFocusRef.current;
    focusRow(target === "active" ? activeEntry?.id : target);
    pendingFocusRef.current = null;
  }, [chain, activeEntry?.id]);

  const announceMove = (from: number, to: number) =>
    setAnnouncement(`${chain[from].displayName} moved to ${to + 1} of ${chain.length}.`);

  const move = (from: number, to: number) => {
    announceMove(from, to);
    editor.move(from, to);
  };

  const sortable = useSortable(
    chain.map((entry) => entry.id),
    move,
    () => {
      setReplacingId(null);
      pressClosesPickerRef.current = false;
    },
  );

  const announceToggle = (index: number) =>
    setAnnouncement(`${chain[index].displayName} ${chain[index].enabled ? "off" : "on"}.`);

  const beforeRemove = (index: number) => {
    setAnnouncement(`${chain[index].displayName} removed.`);
    pendingFocusRef.current = (chain[index + 1] ?? chain[index - 1])?.id ?? "add";
  };

  const contextMenu = useContextMenu<string>();
  const contextIndex = chain.findIndex((entry) => entry.id === contextMenu.at?.target);

  // An undo can take the filter away while its menu is open.
  const contextGone = contextMenu.at !== null && contextIndex < 0;
  useEffect(() => {
    if (!contextGone) return;
    contextMenu.close();
    if (document.activeElement === document.body) addRef.current?.focus();
  }, [contextGone]);

  /** The same behind the gear and a right click. */
  const actionsOf = (entry: ChainEditor["chain"][number], index: number) => {
    const { id: entryId, displayName: name, enabled } = entry;
    return (
      <>
        <MenuItem
          onSelect={() => {
            announceToggle(index);
            editor.toggle(entryId);
          }}
        >
          {enabled ? "Turn off" : "Turn on"}
        </MenuItem>
        {index === activeIndex && collapsedId !== entryId ? (
          <MenuItem onSelect={() => hide(entryId)}>Hide settings</MenuItem>
        ) : null}
        <MenuSeparator />
        <MenuItem onSelect={() => editor.reset(entryId)}>Reset settings</MenuItem>
        <MenuItem onSelect={() => editor.reroll(entryId)}>Randomize settings</MenuItem>
        <MenuItem onSelect={() => onOpenAudio(entryId)}>Audio mixer</MenuItem>
        <MenuChoice
          label="Resolution"
          {...resolutionChoices(entry.resolution, autoResolutions[entryId], (resolution) =>
            editor.setResolution(entryId, resolution),
          )}
        />
        <MenuSeparator />
        <MenuItem onSelect={() => preview.togglePin(entryId)}>
          {preview.pinned.has(entryId) ? "Unpin preview" : "Pin preview"}
        </MenuItem>
        <MenuItem onSelect={() => onFindLooks(name)}>Find looks using this</MenuItem>
        <MenuSeparator />
        <MenuItem
          disabled={editor.isFull}
          onSelect={() => {
            pendingFocusRef.current = "active";
            editor.duplicate(entryId);
          }}
        >
          Duplicate
        </MenuItem>
        {chain.length > 1 ? (
          <>
            <MenuItem disabled={index === 0} onSelect={() => move(index, index - 1)}>
              Move up
            </MenuItem>
            <MenuItem disabled={index === chain.length - 1} onSelect={() => move(index, index + 1)}>
              Move down
            </MenuItem>
          </>
        ) : null}
      </>
    );
  };

  const handleNameKeyDown = (event: KeyboardEvent, index: number) => {
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    const target = index + step;
    if (step !== 0) {
      if (!event.altKey) {
        event.preventDefault();
        if (target >= 0) focusRow(chain[target]?.id);
        return;
      }
      if (chain[target]) {
        announceMove(index, target);
        pendingFocusRef.current = chain[index].id;
      }
    } else if (event.key === " ") {
      announceToggle(index);
    } else if (event.key === "Delete" || event.key === "Backspace") {
      beforeRemove(index);
    }
    editor.handleKeyDown(event, index);
  };

  const remove = (index: number) => {
    beforeRemove(index);
    const entryId = chain[index].id;
    // It fades where it was, while the rows below spring up.
    withViewTransition(() => editor.remove(entryId), {
      parts: [nameRefs.current.get(entryId)?.closest("li")],
    });
  };
  const open = (index: number) => {
    setCollapsedId(null);
    if (index !== activeIndex) editor.setActive(index);
  };
  const hide = (entryId: string) => {
    setCollapsedId(entryId);
    // What was pressed goes away with the settings, so focus the name.
    requestAnimationFrame(() => focusRow(entryId));
  };

  return (
    <div ref={columnRef} className={s.column}>
      <p id={`${id}-keys`} hidden>
        Enter opens the settings, or the filter list once they are open. Space turns the filter on
        or off. Alt with the up and down arrows moves it. Delete removes it.
      </p>
      {editor.isEmpty ? (
        <div className={s.starters}>
          <p className={s.hint}>No filters yet. Start from a look:</p>
          {FEATURED_PRESETS.map((preset) => (
            <Button
              key={preset.name}
              data-tip={preset.desc}
              onClick={() => editor.loadPreset(preset)}
            >
              {preset.name}
            </Button>
          ))}
        </div>
      ) : (
        <ol
          ref={sortable.listRef}
          className={s.list}
          style={{ "--stops": chain.length } as CSSProperties}
          aria-label="Filters"
        >
          {chain.map((entry, index) => {
            const { id: entryId, displayName: name, enabled } = entry;
            const isActive = index === activeIndex;
            const isOpen = isActive && collapsedId !== entryId;
            const isPinned = preview.pinned.has(entryId);
            const place = chain.slice(0, index).filter((other) => other.enabled).length;
            const last = enabled ? stepTimes?.[place] : undefined;
            const step = last?.name === name ? last : undefined;
            const isSlow = enabled && place === slowStep.place;
            const timing = showTimings && step ? <StepTiming {...step} /> : null;
            return (
              <li
                key={entryId}
                ref={enter}
                className={sortable.itemClassName}
                onContextMenu={(event) => {
                  // Menus and popups in the row bubble here through React.
                  if (event.currentTarget.contains(event.target as Node))
                    contextMenu.open(event, entryId);
                }}
              >
                <span
                  className={s.rail}
                  data-part="rail"
                  data-open={isOpen}
                  data-off={!enabled}
                  data-slow={isSlow}
                >
                  {isSlow ? <span className={s.srOnly}>{`${name} slows the video`}</span> : null}
                  {/* For the pointer. The name does the same for keyboards and screen readers. */}
                  <button
                    type="button"
                    className={s.stop}
                    ref={(node) => {
                      if (!node) return;
                      setTipPicture(node, () => (
                        <StepPreview
                          brief
                          like={editor.inputCanvas}
                          name={name}
                          getCanvas={() => preview.getCanvas(entryId, true)}
                        />
                      ));
                    }}
                    data-tip={
                      isSlow
                        ? `${name} slows the video: ${slowStep.ms} ms per frame`
                        : step && formatMs(step.ms)
                    }
                    // Below it would cover the next one.
                    data-tip-side="left"
                    tabIndex={-1}
                    aria-hidden="true"
                    onClick={() => (isOpen ? hide(entryId) : open(index))}
                    {...sortable.handleProps(index)}
                  />
                </span>
                <FilterPicker
                  label={`Replace ${name}`}
                  currentValue={name}
                  open={replacingId === entryId}
                  onOpenChange={(open) => setReplacingId(open ? entryId : null)}
                  onSelect={(choice) => editor.replace(entryId, choice)}
                  restoreFocus={() => nameRefs.current.get(entryId) ?? null}
                  anchor={
                    <div
                      className={s.row}
                      data-part="step"
                      data-open={isOpen}
                      {...sortable.handleProps(index)}
                    >
                      <SortGrip />
                      <button
                        ref={(element) => {
                          if (element) nameRefs.current.set(entryId, element);
                          else nameRefs.current.delete(entryId);
                        }}
                        type="button"
                        className={s.name}
                        data-open={isOpen}
                        data-off={!enabled}
                        aria-haspopup={isOpen ? "dialog" : undefined}
                        aria-expanded={isOpen ? replacingId === entryId : false}
                        aria-describedby={`${id}-keys`}
                        aria-keyshortcuts="Space Delete Alt+ArrowUp Alt+ArrowDown"
                        onPointerDown={() => {
                          pressClosesPickerRef.current = replacingId === entryId;
                        }}
                        onClick={() => {
                          if (isOpen) {
                            if (!pressClosesPickerRef.current) setReplacingId(entryId);
                            pressClosesPickerRef.current = false;
                            return;
                          }
                          open(index);
                        }}
                        onKeyDown={(event) => handleNameKeyDown(event, index)}
                        onKeyUp={(event) => {
                          // Firefox clicks on Space's keyup even when keydown was handled.
                          if (event.key === " ") event.preventDefault();
                        }}
                      >
                        <Glitch className={s.label} data-tip={entry.filter.description}>
                          {name}
                        </Glitch>
                        {enabled ? null : <span className={s.srOnly}>, off</span>}
                        {isOpen ? <Caret /> : null}
                      </button>
                      {timing && !isOpen ? timing : null}
                      {isOpen ? (
                        <Menu
                          label={`${name} actions`}
                          trigger={
                            <IconButton
                              icon="gear"
                              label={`More actions for ${name}`}
                              className={s.more}
                            />
                          }
                        >
                          {actionsOf(entry, index)}
                        </Menu>
                      ) : null}
                      <IconButton
                        icon={enabled ? "eye" : "eyeOff"}
                        label={`Turn ${enabled ? "off" : "on"} ${name}`}
                        tip=""
                        className={cx(s.more, enabled && s.onHover)}
                        onClick={() => {
                          announceToggle(index);
                          editor.toggle(entryId);
                        }}
                      />
                      <IconButton
                        icon="trash"
                        label={`Remove ${name}`}
                        tip=""
                        className={cx(s.more, s.trash, s.onHover)}
                        onClick={() => remove(index)}
                      />
                    </div>
                  }
                />
                {isPinned ? (
                  <StepPreview
                    name={name}
                    like={editor.inputCanvas}
                    getCanvas={() => preview.getCanvas(entryId)}
                  />
                ) : null}
                {isOpen ? (
                  <div
                    ref={enter}
                    className={s.settings}
                    role="group"
                    aria-label={`${name} settings`}
                  >
                    {/* Here the open name keeps the whole row. */}
                    {timing}
                    {entry.filter.description ? (
                      <p className={s.description}>{entry.filter.description}</p>
                    ) : null}
                    <FilterControls key={name} inputCanvas={editor.inputCanvas} />
                    <MixControls mix={entry.mix} onChange={(mix) => editor.setMix(entryId, mix)} />
                  </div>
                ) : null}
              </li>
            );
          })}
        </ol>
      )}
      {contextMenu.at && contextIndex >= 0 ? (
        <ContextMenu
          at={contextMenu.at}
          onClose={contextMenu.close}
          label={`${chain[contextIndex].displayName} actions`}
        >
          {actionsOf(chain[contextIndex], contextIndex)}
          <MenuSeparator />
          <MenuItem
            danger
            onSelect={() => {
              beforeRemove(contextIndex);
              editor.remove(chain[contextIndex].id);
            }}
          >
            Remove
          </MenuItem>
        </ContextMenu>
      ) : null}
      <div className={s.adding} data-part="step-actions">
        <div className={s.split}>
          <FilterPicker
            label="Add a filter"
            onSelect={(choice) => {
              addedRef.current = true;
              editor.add(choice);
            }}
            restoreFocus={() => {
              if (!addedRef.current) return null;
              addedRef.current = false;
              return nameRefs.current.get(activeIdRef.current ?? "") ?? null;
            }}
            trigger={
              <Button
                ref={addRef}
                variant="solid"
                className={s.add}
                aria-label="Add filter"
                disabled={editor.isFull}
                aria-describedby={editor.isFull ? `${id}-full` : undefined}
              >
                Add
              </Button>
            }
          />
          <Button
            variant="solid"
            className={s.addRandom}
            aria-label="Add a random filter"
            data-tip="Add a random filter"
            disabled={editor.isFull}
            onClick={() => {
              const choice = randomFilter(glAvailable());
              editor.add(choice);
              setAnnouncement(`${choice.displayName} added.`);
              if (chain.length + 1 >= editor.maxLength) pendingFocusRef.current = "active";
            }}
          >
            <Icon name="dice" />
          </Button>
        </div>
        <Button data-tip="Swap the chain for a ready-made look" onClick={() => onFindLooks("")}>
          Looks
        </Button>
        <IconButton
          icon="diceChain"
          label="Random chain"
          className={s.dice}
          onClick={editor.randomChain}
        />
        <IconButton
          icon="trashChain"
          label="Clear chain"
          className={s.clear}
          disabled={editor.isEmpty}
          onClick={() => {
            editor.clear();
            addRef.current?.focus();
          }}
        />
      </div>
      {editor.isFull ? (
        <p id={`${id}-full`} className={s.hint}>
          {editor.maxLength} filters is the most a chain can hold. Remove one to add another.
        </p>
      ) : null}
      <div className={s.srOnly} aria-live="polite">
        {announcement}
      </div>
    </div>
  );
});
