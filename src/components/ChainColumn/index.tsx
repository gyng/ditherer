import {
  useEffect,
  useImperativeHandle,
  type RefObject,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  memo,
  type KeyboardEvent,
  type MouseEvent,
  type CSSProperties,
} from "react";
import type { ChainEditor } from "components/ChainList/useChainEditor";
import type { StepTime } from "reducers/filters";
import { setTipPicture } from "@src/ui/Tooltip";
import { favoriteFilters } from "components/favorites";
import { FilterPicker } from "components/FilterPicker";
import {
  Button,
  Glitch,
  Menu,
  MenuChoice,
  MenuItem,
  MenuSeparator,
  MenuSub,
  SortGrip,
  ContextMenu,
  useContextMenu,
  useSortable,
} from "@src/ui";
import { cx } from "@src/ui/cx";
import { Caret } from "@src/ui/Caret";
import { enter } from "@src/ui/enter";
import { Icon } from "@src/ui/Icon";
import { IconButton } from "@src/ui/IconButton";
import { randomFilter } from "components/filterCatalog";
import { blockedCode, glAvailable, sameTrack } from "@gyng/ditherer-filters";
import { resolutionChoices } from "./resolutionChoices";
import { BranchControls } from "./BranchControls";
import { flushSync } from "react-dom";
import { useShortcuts, withKey, shortcutLabel } from "utils/shortcuts";
import { rememberScroll, type Workspace, type Picker } from "./workspace";
import { Inspector } from "./Inspector";
import { EntrySettings } from "./EntrySettings";
import { Starters } from "./Starters";
import { StepPreview } from "./StepPreview";
import type { Resolutions } from "utils/adaptiveResolution";
import { formatStepTime } from "utils/frameTiming";
import { useLineMotion } from "./useLineMotion";
import { useSettle } from "./useSettle";
import { lanesOf } from "reducers/branches";
import { withViewTransition } from "@src/ui/viewTransition";
import s from "./styles.module.css";

/** Another filter in its place, one behind it on its line or on the main one, or a branch. */
type Purpose = "replace" | "behind" | "main" | "branch";
const PICKS: Record<Purpose, (name: string) => string> = {
  replace: (name) => `Replace ${name}`,
  behind: (name) => `Insert behind ${name}`,
  main: (name) => `Insert behind the branch of ${name}`,
  branch: (name) => `Branch beside ${name}`,
};

type ChainColumnProps = {
  workspace: Workspace;
  pickerRef: RefObject<Picker | null>;
  editor: ChainEditor;
  onOpenAudio: (entryId: string) => void;
  /** Opens the looks, searched for a filter's name unless it is empty. */
  onFindLooks: (filterName: string) => void;
  onSaveLook: () => void;
  /** What each filter that is on last took. */
  stepTimes: StepTime[] | null;
  /** Puts those times beside the names. */
  showTimings: boolean;
  /** Shows the image after each filter at its stop on the line. */
  showPictures: boolean;
  onShowPictures: (on: boolean) => void;
  /** The one that slows the video. */
  slowStep: { id: string | null; ms: number; group?: string };
  /** What filters that are on Auto work at. */
  autoResolutions: Resolutions;
};

const StepTiming = (step: StepTime) => (
  <span
    className={s.timing}
    data-tip={
      step.groupSize
        ? `${step.backend} time for ${step.groupSize} filters together`
        : step.backend === "Fused"
          ? "Rendered with neighboring filters that share one time"
          : step.backend === "Resident"
            ? "WebGL keeps this result on the GPU for the next filter"
            : step.backend
    }
  >
    {formatStepTime(step)}
  </span>
);

/** On the line below a stop, where a plus follows the pointer. */
const InsertButton = ({
  lane,
  open,
  onClick,
  onMenu,
}: {
  lane: number;
  open: boolean;
  onClick: () => void;
  onMenu: (event: MouseEvent) => void;
}) => (
  <button
    type="button"
    className={s.insert}
    style={{ "--lane": lane } as CSSProperties}
    data-open={open}
    tabIndex={-1}
    aria-hidden="true"
    onPointerMove={({ clientY, currentTarget }) =>
      currentTarget.style.setProperty(
        "--at",
        `${clientY - currentTarget.getBoundingClientRect().top}px`,
      )
    }
    onClick={onClick}
    onContextMenu={onMenu}
  >
    <span />
  </button>
);

/** The chain: one row per filter, with the active one's settings in place. */
export const ChainColumn = memo(function ChainColumn({
  editor,
  workspace,
  pickerRef,
  onOpenAudio,
  onFindLooks,
  onSaveLook,
  stepTimes,
  showTimings,
  showPictures,
  onShowPictures,
  slowStep,
  autoResolutions,
}: ChainColumnProps) {
  const { chain, activeEntry, activeIndex, preview } = editor;
  useShortcuts();
  const compact = workspace.compact && !editor.isEmpty;
  const hasThumbnails =
    showPictures || (compact && chain.some((entry) => preview.pinned.has(entry.id)));
  const favorites = favoriteFilters.use();
  const id = useId();
  const [collapsedId, setCollapsedId] = useState<string | null>(null);
  const openId = activeEntry?.id === collapsedId ? null : activeEntry?.id;
  const columnRef = useSettle(
    [...chain.map((entry) => `${entry.id} ${entry.displayName}`), openId, compact].join(),
  );
  /** Whose filter list is open, and what the choice is for. */
  const [picking, setPicking] = useState<{ id: string; purpose: Purpose } | null>(null);
  useLayoutEffect(
    () =>
      compact ? rememberScroll(columnRef.current?.querySelector("ol") ?? null, "chain") : undefined,
    [compact, columnRef],
  );
  const replacingId = picking?.purpose === "replace" ? picking.id : null;
  const lanes = lanesOf(chain);
  const width = Math.max(0, ...lanes.map(({ lane }) => lane));
  const [announcement, setAnnouncement] = useState("");
  const nameRefs = useRef(new Map<string, HTMLButtonElement>());
  const addRef = useRef<HTMLButtonElement>(null);
  useImperativeHandle(
    pickerRef,
    () => ({
      add: () => addRef.current?.click(),
      branch: () => {
        if (activeEntry && !activeEntry.branch)
          setPicking({ id: activeEntry.id, purpose: "branch" });
      },
      search: () => {
        flushSync(() => setCollapsedId(null));
        const field = columnRef.current?.querySelector<HTMLInputElement>("[data-filter-search]");
        field?.focus();
        field?.select();
      },
      replace: () => {
        if (activeEntry) setPicking({ id: activeEntry.id, purpose: "replace" });
      },
    }),
    [activeEntry, columnRef],
  );
  const addedRef = useRef(false);
  const insertedRef = useRef(false);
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
  }, [activeEntry?.id]);

  // A layout change or a new thumbnail can move the selected row outside the list.
  useLayoutEffect(() => {
    if (!compact || !openId) return;
    const row = nameRefs.current.get(openId);
    const list = row?.closest("ol");
    if (!row || !list) return;
    const reveal = () => {
      const bounds = list.getBoundingClientRect();
      const item = row.getBoundingClientRect();
      if (item.top < bounds.top) list.scrollTop -= bounds.top - item.top;
      else if (item.bottom > bounds.bottom) list.scrollTop += item.bottom - bounds.bottom;
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(list);
    return () => observer.disconnect();
  }, [compact, openId, hasThumbnails, activeIndex]);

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
      setPicking(null);
      pressClosesPickerRef.current = false;
    },
  );

  const signal = useLineMotion(columnRef, chain, hasThumbnails);

  const toggle = (index: number) => {
    const entry = chain[index];
    if (blockedCode(entry.filter)) {
      open(index);
      setAnnouncement("Review the code before turning on " + entry.displayName + ".");
      return;
    }
    setAnnouncement(`${entry.displayName} ${entry.enabled ? "off" : "on"}.`);
    editor.toggle(entry.id);
  };

  const beforeRemove = (index: number) => {
    setAnnouncement(`${chain[index].displayName} removed.`);
    pendingFocusRef.current = (chain[index + 1] ?? chain[index - 1])?.id ?? "add";
  };

  const contextMenu = useContextMenu<string>();
  const contextIndex = chain.findIndex((entry) => entry.id === contextMenu.at?.target);

  /** Between two filters, and on what is left of the column. */
  const lineMenu = useContextMenu<{ id: string; onMain: boolean }>();
  const line = lineMenu.at?.target;
  const lineEntry = chain.find((entry) => entry.id === line?.id);
  const columnMenu = useContextMenu<null>();

  // An undo can take the filter away while its menu is open.
  const contextGone =
    (contextMenu.at !== null && contextIndex < 0) || (lineMenu.at !== null && !lineEntry);
  useEffect(() => {
    if (!contextGone) return;
    contextMenu.close();
    lineMenu.close();
    if (document.activeElement === document.body) addRef.current?.focus();
  }, [contextGone]);

  const { copied } = editor;
  const copy = (label: string, run: () => void, which: ChainEditor["chain"]) => {
    run();
    signal(which.map((entry) => entry.id));
    setAnnouncement(`${label} copied.`);
  };
  const paste = (entryId?: string, onMain = false) => {
    if (!copied) return;
    pendingFocusRef.current = "active";
    setCollapsedId(null);
    editor.paste(entryId, onMain);
    setAnnouncement(`${copied.label} pasted.`);
  };

  /** The same behind the gear and a right click. */
  const actionsOf = (entry: ChainEditor["chain"][number], index: number) => {
    const { id: entryId, displayName: name, enabled } = entry;
    return (
      <>
        <MenuItem
          onSelect={() => {
            toggle(index);
          }}
        >
          {blockedCode(entry.filter) ? "Review code" : enabled ? "Turn off" : "Turn on"}
        </MenuItem>
        {index === activeIndex && collapsedId !== entryId ? (
          <MenuItem onSelect={() => hide(entryId)}>Hide settings</MenuItem>
        ) : null}
        <MenuSeparator />
        <MenuItem keyHint={shortcutLabel("reset-filter")} onSelect={() => editor.reset(entryId)}>
          Reset settings
        </MenuItem>
        <MenuItem
          keyHint={shortcutLabel("randomize-filter")}
          onSelect={() => editor.reroll(entryId)}
        >
          Randomize settings
        </MenuItem>
        <MenuItem keyHint={shortcutLabel("audio-filter")} onSelect={() => onOpenAudio(entryId)}>
          Audio mixer
        </MenuItem>
        <MenuChoice
          label="Resolution"
          {...resolutionChoices(entry.resolution, autoResolutions[entryId], (resolution) =>
            editor.setResolution(entryId, resolution),
          )}
        />
        <MenuSeparator />
        <MenuItem
          keyHint={shortcutLabel("copy-filter")}
          onSelect={() => copy(name, () => editor.copy(entryId), [entry])}
        >
          Copy
        </MenuItem>
        {entry.branch ? (
          <MenuItem
            keyHint={shortcutLabel("copy-branch")}
            onSelect={() =>
              copy(
                "Branch",
                () => editor.copyBranch(entryId),
                chain.filter((one) => sameTrack(one, entry)),
              )
            }
          >
            Copy branch
          </MenuItem>
        ) : null}
        {copied ? (
          <MenuItem
            keyHint={shortcutLabel("paste-filter")}
            disabled={!editor.canPaste}
            onSelect={() => paste(entryId)}
          >
            {copied.isBranch ? "Paste branch here" : `Paste ${copied.label} below`}
          </MenuItem>
        ) : null}
        {copied?.entries.length === 1 && copied.entries[0].displayName === name ? (
          <MenuItem
            onSelect={() => {
              editor.pasteSettings(entryId);
              signal([entryId]);
              setAnnouncement(`Settings pasted on ${name}.`);
            }}
          >
            Paste settings
          </MenuItem>
        ) : null}
        <MenuSeparator />
        <MenuSub label="Preview">
          <MenuItem onSelect={() => preview.togglePin(entryId)}>
            {preview.pinned.has(entryId) ? "Unpin preview" : "Pin preview"}
          </MenuItem>
          <MenuItem
            keyHint={shortcutLabel("filter-pictures")}
            onSelect={() => onShowPictures(!showPictures)}
          >
            {showPictures ? "Unpin all previews" : "Pin all previews"}
          </MenuItem>
        </MenuSub>
        <MenuItem onSelect={() => onFindLooks(name)}>Find looks using this</MenuItem>
        <MenuItem onSelect={() => favoriteFilters.toggle(name)}>
          {favorites.has(name) ? "Remove from favorites" : "Add to favorites"}
        </MenuItem>
        <MenuSeparator />
        <MenuItem
          disabled={editor.isFull}
          onSelect={() => {
            pendingFocusRef.current = "active";
            editor.duplicate(entryId);
          }}
          keyHint={shortcutLabel("duplicate-filter")}
        >
          Duplicate
        </MenuItem>
        <MenuItem disabled={editor.isFull} onSelect={() => pickLater(entryId, "behind")}>
          Insert a filter below
        </MenuItem>
        {entry.branch ? (
          <MenuItem
            onSelect={() => {
              setAnnouncement("The branch is now part of the chain.");
              editor.setBranch(entryId, null);
            }}
          >
            Put branch into the chain
          </MenuItem>
        ) : (
          <MenuItem
            keyHint={shortcutLabel("add-branch")}
            disabled={editor.isFull}
            onSelect={() => pickLater(entryId, "branch")}
          >
            Add a branch
          </MenuItem>
        )}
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

  /** Once a menu has closed, as its focus would close the list. */
  const pickLater = (entryId: string, purpose: Purpose) =>
    window.setTimeout(() => setPicking({ id: entryId, purpose }));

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
      event.preventDefault();
      toggle(index);
      return;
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
    <div
      ref={columnRef}
      className={s.column}
      data-compact={compact || undefined}
      onContextMenu={(event) => {
        if (event.currentTarget.contains(event.target as Node)) columnMenu.open(event, null);
      }}
    >
      <p id={`${id}-keys`} hidden>
        Enter opens the settings, or the filter list once they are open. Space turns the filter on
        or off. Alt with the up and down arrows moves it. Delete removes it.
      </p>
      {editor.isEmpty ? (
        <Starters
          editor={editor}
          onUse={() => {
            pendingFocusRef.current = "active";
          }}
        />
      ) : (
        <ol
          ref={sortable.listRef}
          className={s.list}
          data-pictures={hasThumbnails || undefined}
          style={{ "--stops": chain.length, "--lanes": width } as CSSProperties}
          aria-label="Filters"
        >
          {chain.map((entry, index) => {
            const { id: entryId, displayName: name, enabled } = entry;
            const isActive = index === activeIndex;
            const isOpen = isActive && collapsedId !== entryId;
            const isPinned = preview.pinned.has(entryId);
            const last = enabled ? stepTimes?.find((step) => step.id === entryId) : undefined;
            const step = last?.name === name ? last : undefined;
            const isSlow = enabled && entryId === slowStep.id;
            const purpose = picking?.id === entryId ? picking.purpose : null;
            const beside = lanes.filter(({ start, last }) => index >= start && index <= last);
            const own = beside.find(({ first }) => entry.branch && index >= first);
            const joining = own?.last === index ? own : undefined;
            const timing = showTimings && step ? <StepTiming {...step} /> : null;
            return (
              <li
                key={entryId}
                data-step-id={entryId}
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
                  data-on={own ? "branch" : "main"}
                  style={{ "--lane": own?.lane ?? 0 } as CSSProperties}
                >
                  {beside.map(({ branch, lane, start, first, last }) => (
                    <span
                      key={`${branch.id} ${first}`}
                      className={s.track}
                      style={{ "--lane": lane } as CSSProperties}
                      data-branch={branch.id}
                      data-from={branch.from}
                      data-splits={index === start}
                      data-joins={index === last}
                    />
                  ))}
                  {(showPictures || (compact && isPinned)) && enabled ? (
                    <StepPreview
                      stop
                      name={name}
                      like={editor.inputCanvas}
                      getCanvas={(size) => preview.getCanvas(entryId, size)}
                    />
                  ) : null}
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
                          getCanvas={(size) => preview.getCanvas(entryId, size)}
                        />
                      ));
                    }}
                    data-tip={
                      isSlow
                        ? slowStep.group
                          ? `${slowStep.group} take ${slowStep.ms} ms per frame together`
                          : `${name} takes ${slowStep.ms} ms per frame`
                        : step && formatStepTime(step)
                    }
                    // Below it would cover the next one.
                    data-tip-side="left"
                    tabIndex={-1}
                    aria-hidden="true"
                    onClick={() => (isOpen ? hide(entryId) : open(index))}
                    {...sortable.handleProps(index)}
                  />
                </span>
                {/* For the pointer. The menu does the same for keyboards and screen readers. */}
                {editor.isFull ? null : (
                  <>
                    <InsertButton
                      lane={own?.lane ?? 0}
                      open={purpose === "behind"}
                      onClick={() => setPicking({ id: entryId, purpose: "behind" })}
                      onMenu={(event) => lineMenu.open(event, { id: entryId, onMain: false })}
                    />
                    {joining ? (
                      <InsertButton
                        lane={0}
                        open={purpose === "main"}
                        onClick={() => setPicking({ id: entryId, purpose: "main" })}
                        onMenu={(event) => lineMenu.open(event, { id: entryId, onMain: true })}
                      />
                    ) : null}
                  </>
                )}
                <FilterPicker
                  label={purpose ? PICKS[purpose](name) : `Replace ${name}`}
                  currentValue={purpose === null || purpose === "replace" ? name : undefined}
                  startWithAll={editor.isStarter}
                  open={purpose !== null}
                  onOpenChange={(open) =>
                    setPicking(open ? { id: entryId, purpose: "replace" } : null)
                  }
                  onSelect={(choice) => {
                    if (purpose === null || purpose === "replace") {
                      editor.replace(entryId, choice);
                      return;
                    }
                    insertedRef.current = true;
                    setCollapsedId(null);
                    if (purpose === "branch") editor.addBranch(entryId, choice);
                    else editor.insert(entryId, choice, purpose === "main");
                    setAnnouncement(
                      purpose === "branch"
                        ? `${choice.displayName} branches off beside ${name}.`
                        : `${choice.displayName} added behind ${name}.`,
                    );
                  }}
                  restoreFocus={() => {
                    const target = insertedRef.current ? activeIdRef.current : entryId;
                    insertedRef.current = false;
                    return nameRefs.current.get(target ?? "") ?? null;
                  }}
                  anchor={
                    <div
                      className={s.row}
                      data-part="step"
                      data-open={isOpen}
                      onClick={(event) => {
                        // Include the number, timing and padding in the row's hit area.
                        // The buttons and their portalled menus have their own actions.
                        const target = event.target as Element;
                        if (
                          isOpen ||
                          !event.currentTarget.contains(target) ||
                          target.closest("button")
                        )
                          return;
                        open(index);
                        focusRow(entryId);
                      }}
                      {...sortable.handleProps(index)}
                    >
                      <SortGrip />
                      {workspace.numbers ? (
                        <span className={s.number} aria-hidden="true">
                          {index + 1}
                        </span>
                      ) : null}
                      <button
                        ref={(element) => {
                          if (element) nameRefs.current.set(entryId, element);
                          else nameRefs.current.delete(entryId);
                        }}
                        type="button"
                        className={s.name}
                        data-open={isOpen}
                        data-off={!enabled}
                        aria-current={isOpen ? "step" : undefined}
                        aria-haspopup={isOpen ? "dialog" : undefined}
                        aria-expanded={isOpen ? replacingId === entryId : false}
                        aria-describedby={`${id}-keys`}
                        aria-keyshortcuts="Space Delete Alt+ArrowUp Alt+ArrowDown"
                        onPointerDown={() => {
                          pressClosesPickerRef.current = replacingId === entryId;
                        }}
                        onClick={() => {
                          if (!isOpen) open(index);
                          else if (!pressClosesPickerRef.current)
                            setPicking({ id: entryId, purpose: "replace" });
                          pressClosesPickerRef.current = false;
                        }}
                        onKeyDown={(event) => handleNameKeyDown(event, index)}
                        onKeyUp={(event) => {
                          // Firefox clicks on Space's keyup even when keydown was handled.
                          if (event.key === " ") event.preventDefault();
                        }}
                      >
                        <Glitch
                          className={s.label}
                          data-tip={
                            isOpen
                              ? withKey(PICKS.replace(name), "replace-filter")
                              : entry.filter.description
                          }
                          // Below it would cover the settings, or the search of the open list.
                          data-tip-side="left"
                        >
                          {name + (blockedCode(entry.filter) ? " · Review code" : "")}
                        </Glitch>
                        {own ? <span className={s.srOnly}>, on a branch</span> : null}
                        {enabled ? null : <span className={s.srOnly}>, off</span>}
                        {isOpen ? <Caret /> : null}
                      </button>
                      {timing && (!isOpen || compact) ? timing : null}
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
                      ) : (
                        <IconButton
                          icon="replace"
                          className={s.more}
                          label={PICKS.replace(name)}
                          tip={
                            isActive
                              ? withKey(PICKS.replace(name), "replace-filter")
                              : PICKS.replace(name)
                          }
                          onClick={() => setPicking({ id: entryId, purpose: "replace" })}
                        />
                      )}
                      <IconButton
                        icon={enabled ? "eye" : "eyeOff"}
                        label={
                          blockedCode(entry.filter)
                            ? "Review code for " + name
                            : `Turn ${enabled ? "off" : "on"} ${name}`
                        }
                        tip=""
                        className={cx(s.more, enabled && !workspace.eyes && s.onHover)}
                        onClick={() => {
                          toggle(index);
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
                {isPinned && !compact ? (
                  <StepPreview
                    name={name}
                    like={editor.inputCanvas}
                    getCanvas={(size) => preview.getCanvas(entryId, size)}
                  />
                ) : null}
                {isOpen && !compact ? (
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
                    <EntrySettings key={name} entry={entry} editor={editor} />
                  </div>
                ) : null}
                {joining && !compact ? (
                  <div className={s.join} role="group" aria-label="Where the branch joins">
                    <BranchControls
                      branch={joining.branch}
                      onChange={(change) => editor.setBranch(entryId, change)}
                    />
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
      {lineMenu.at && line && lineEntry ? (
        <ContextMenu at={lineMenu.at} onClose={lineMenu.close} label="Line actions">
          <MenuItem
            disabled={editor.isFull}
            onSelect={() => pickLater(line.id, line.onMain ? "main" : "behind")}
          >
            Insert a filter
          </MenuItem>
          <MenuItem
            disabled={editor.isFull}
            onSelect={() => {
              const choice = randomFilter(glAvailable());
              pendingFocusRef.current = "active";
              setCollapsedId(null);
              editor.insert(line.id, choice, line.onMain);
              setAnnouncement(`${choice.displayName} added.`);
            }}
          >
            Insert a random filter
          </MenuItem>
          {copied ? (
            <MenuItem
              disabled={!editor.canPaste}
              onSelect={() => paste(line.id, line.onMain && !copied.isBranch)}
            >
              {`Paste ${copied.label}`}
            </MenuItem>
          ) : null}
          {lineEntry.branch ? null : (
            <MenuItem disabled={editor.isFull} onSelect={() => pickLater(line.id, "branch")}>
              Start a branch
            </MenuItem>
          )}
        </ContextMenu>
      ) : null}
      {columnMenu.at ? (
        <ContextMenu at={columnMenu.at} onClose={columnMenu.close} label="Chain actions">
          <MenuItem
            disabled={editor.isFull}
            keyHint={shortcutLabel("add-filter")}
            // Once the menu has closed, as its focus would close the list.
            onSelect={() => window.setTimeout(() => addRef.current?.click())}
          >
            Add a filter
          </MenuItem>
          {copied ? (
            <MenuItem
              keyHint={shortcutLabel("paste-filter")}
              disabled={!editor.canPaste}
              onSelect={() => paste()}
            >
              {`Paste ${copied.label}`}
            </MenuItem>
          ) : null}
          <MenuItem
            disabled={editor.isEmpty}
            keyHint={shortcutLabel("copy-filters")}
            onSelect={() => copy(chain.length === 1 ? "Filter" : "Filters", editor.copyAll, chain)}
          >
            Copy all filters
          </MenuItem>
          <MenuSeparator />
          <MenuItem keyHint={shortcutLabel("looks")} onSelect={() => onFindLooks("")}>
            Browse looks
          </MenuItem>
          <MenuItem
            keyHint={shortcutLabel("save-chain")}
            disabled={editor.isEmpty}
            onSelect={onSaveLook}
          >
            Save as a look
          </MenuItem>
          <MenuItem keyHint={shortcutLabel("random-chain")} onSelect={editor.randomChain}>
            Random chain
          </MenuItem>
          <MenuSeparator />
          <MenuItem onSelect={() => onShowPictures(!showPictures)}>
            {showPictures ? "Unpin all previews" : "Pin all previews"}
          </MenuItem>
          <MenuItem
            keyHint={shortcutLabel("clear")}
            danger
            disabled={editor.isEmpty}
            onSelect={editor.clear}
          >
            Clear chain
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
                data-tip={withKey(
                  activeEntry?.branch ? "Add to branch" : "Add filter",
                  "add-filter",
                )}
                variant="solid"
                className={s.add}
                aria-label={activeEntry?.branch ? "Add to branch" : "Add filter"}
                disabled={editor.isFull}
                aria-describedby={editor.isFull ? `${id}-full` : undefined}
              >
                <span>
                  Add
                  {activeEntry?.branch ? <span className={s.branchSuffix}> to branch</span> : null}
                </span>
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
        <Button
          className={s.looks}
          data-tip={withKey("Swap the chain for a ready-made look", "looks")}
          onClick={() => onFindLooks("")}
        >
          <Icon name="look" />
          Looks
        </Button>
        <IconButton
          icon="diceChain"
          label="Random chain"
          tip={withKey("Random chain", "random-chain")}
          className={s.dice}
          onClick={editor.randomChain}
        />
        <IconButton
          icon="bookmark"
          label="Save as a look"
          tip={withKey("Save as a look", "save-chain")}
          className={s.dice}
          disabled={editor.isEmpty}
          onClick={onSaveLook}
        />
        <IconButton
          icon="trashChain"
          label="Clear chain"
          tip={withKey("Clear chain", "clear")}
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
      {compact && activeEntry && openId ? (
        <Inspector
          editor={editor}
          entry={activeEntry}
          onSelect={(index) => {
            pendingFocusRef.current = "active";
            open(index);
          }}
        />
      ) : null}
      <div className={s.srOnly} aria-live="polite">
        {announcement}
      </div>
    </div>
  );
});
