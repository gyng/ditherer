import { useEffect, useRef, useState } from "react";
import { Button, Dialog, IconButton, TextField } from "@src/ui";
import { cx } from "@src/ui/cx";
import {
  comboLabel,
  comboOf,
  isChanged,
  keysOf,
  refusalOf,
  resetShortcut,
  resetShortcuts,
  setShortcut,
  SHORTCUT_GROUPS,
  spokenCombo,
  useShortcuts,
} from "utils/shortcuts";
import s from "./ShortcutsDialog.module.css";

/** What cannot be changed, as it is part of how something is held or typed. */
const FIXED = [
  {
    label: "On a focused filter name",
    rows: [
      { label: "Focus previous or next filter", keys: "↑ / ↓" },
      { label: "Open settings, then choose a replacement", keys: "Enter" },
      { label: "Turn filter on or off", keys: "Space" },
      {
        label: "Move filter up or down",
        keys: comboLabel("Alt+ArrowUp") + " / " + comboLabel("Alt+ArrowDown"),
      },
      { label: "Remove filter", keys: "Delete / Backspace" },
    ],
  },
  {
    label: "With the mouse",
    rows: [
      { label: "Pan", keys: "Space + drag" },
      { label: "Straight line, or a square", keys: "Shift + draw" },
      { label: "Take a color from the picture", keys: `${comboLabel("Alt+")} click` },
      { label: "Resize from the middle", keys: `${comboLabel("Alt+")} drag` },
      { label: "Paste a picture", keys: comboLabel("Mod+V") },
    ],
  },
  {
    label: "With fingers",
    rows: [
      { label: "Zoom and pan", keys: "Two fingers" },
      { label: "Undo while drawing", keys: "Tap with two" },
      { label: "Redo while drawing", keys: "Tap with three" },
      { label: "Take a color from the picture", keys: "Hold while drawing" },
      { label: "Menu of the picture", keys: "Hold" },
    ],
  },
];

const plain = (text: string) => text.toLowerCase();

/** Every shortcut. Press one, then the keys it should have. */
export const ShortcutsDialog = ({ onClose }: { onClose: () => void }) => {
  useShortcuts();
  const [query, setQuery] = useState("");
  const [waiting, setWaiting] = useState<string | null>(null);
  /** Shown below the shortcut it is about. */
  const [message, setMessage] = useState<{ id: string; text: string } | null>(null);
  const waitingRef = useRef(waiting);
  waitingRef.current = waiting;
  const tellOf = (id: string, before: ReturnType<typeof setShortcut>) => {
    const taken = before.map(
      ({ label, keys }) => `${keys.map(comboLabel).join(" and ")} from ${label}`,
    );
    setMessage(taken.length > 0 ? { id, text: `Taken: ${taken.join(", ")}` } : null);
  };
  /** Only for those who cannot see it. */
  const [spoken, setSpoken] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  /** The button that was pressed is gone after it. */
  const focusKeys = (id: string) =>
    listRef.current?.querySelector<HTMLElement>(`[data-keys="${id}"]`)?.focus();
  const tellRef = useRef(tellOf);
  tellRef.current = tellOf;

  useEffect(() => {
    if (!waiting) return;
    // First of all, so that the window does not close and no other shortcut runs.
    const onKeyDown = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.key === "Escape") {
        setWaiting(null);
        setMessage(null);
        return;
      }
      const combo = comboOf(event);
      if (!combo) return;
      const refusal = refusalOf(combo, waiting);
      if (refusal) {
        setMessage({ id: waiting, text: `${comboLabel(combo)}: ${refusal}` });
        return;
      }
      setSpoken(`Set to ${comboLabel(combo)}`);
      tellRef.current(waiting, setShortcut(waiting, combo));
      setWaiting(null);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [waiting]);

  const wanted = plain(query.trim());
  /** By what it does, or by its keys. */
  const matches = (group: string, label: string, keys: string[]) =>
    [group, label, ...keys].some((text) => plain(text).includes(wanted));
  const groups = SHORTCUT_GROUPS.map((group) => ({
    ...group,
    shortcuts: group.shortcuts.filter(({ id, label }) =>
      matches(
        group.label,
        label,
        keysOf(id).flatMap((key) => [comboLabel(key), spokenCombo(key)]),
      ),
    ),
  })).filter(({ shortcuts }) => shortcuts.length > 0);
  const fixed = FIXED.map((group) => ({
    ...group,
    rows: group.rows.filter(({ label, keys }) => matches(group.label, label, [keys])),
  })).filter(({ rows }) => rows.length > 0);
  const changes = SHORTCUT_GROUPS.flatMap(({ shortcuts }) => shortcuts).filter(({ id }) =>
    isChanged(id),
  ).length;

  return (
    <Dialog
      title="Keyboard shortcuts"
      size="large"
      onClose={onClose}
      footer={
        <>
          <span className={s.count}>
            {changes ? `${changes} changed` : "Press a shortcut to change it"}
          </span>
          <Button
            waiting={!changes}
            onClick={() => {
              resetShortcuts();
              setMessage(null);
              setSpoken("All shortcuts are as they came");
            }}
          >
            Reset all
          </Button>
        </>
      }
    >
      <div className={s.search}>
        <TextField
          label="Search shortcuts"
          type="search"
          placeholder="Search by name or key"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      <div ref={listRef} className={s.groups}>
        {groups.map(({ label: group, shortcuts }) => (
          <section key={group} aria-label={group}>
            <h3 className={s.group}>{group}</h3>
            {shortcuts.map(({ id, label }) => {
              const keys = keysOf(id);
              const isWaiting = waiting === id;
              return (
                <div key={id} className={s.item} data-waiting={isWaiting}>
                  <div className={s.row}>
                    <span className={s.label}>{label}</span>
                    {isChanged(id) ? (
                      <IconButton
                        icon="undo"
                        className={s.reset}
                        label={`Reset the shortcut of ${label}`}
                        tip="Reset"
                        onClick={() => {
                          tellOf(id, resetShortcut(id));
                          const own = keysOf(id).map(comboLabel).join(" or ");
                          setSpoken(`${label} is back to ${own || "no shortcut"}`);
                          focusKeys(id);
                        }}
                      />
                    ) : null}
                    {keys.length > 0 ? (
                      <IconButton
                        icon="close"
                        tip=""
                        className={s.clear}
                        label={`Remove the shortcut of ${label}`}
                        onClick={() => {
                          setShortcut(id, null);
                          setMessage(null);
                          setSpoken(`${label} has no shortcut now`);
                          focusKeys(id);
                        }}
                      />
                    ) : null}
                    <button
                      type="button"
                      data-keys={id}
                      className={cx(s.keys, isWaiting && s.waiting)}
                      aria-label={`${label}: ${isWaiting ? "press the new keys" : keys.map(comboLabel).join(" or ") || "no shortcut"}`}
                      onClick={() => {
                        setMessage(null);
                        setSpoken("");
                        setWaiting(isWaiting ? null : id);
                      }}
                      onBlur={() => {
                        if (waitingRef.current === id) setWaiting(null);
                      }}
                    >
                      {isWaiting ? (
                        <kbd>Press keys</kbd>
                      ) : keys.length > 0 ? (
                        keys.map((key) => <kbd key={key}>{comboLabel(key)}</kbd>)
                      ) : (
                        <span className={s.none}>Set</span>
                      )}
                    </button>
                  </div>
                  {message?.id === id ? <p className={s.message}>{message.text}</p> : null}
                </div>
              );
            })}
          </section>
        ))}
        {fixed.map(({ label: group, rows }) => (
          <section key={group} aria-label={group}>
            <h3 className={s.group}>{group}</h3>
            {rows.map(({ label, keys }) => (
              <div key={label} className={s.row}>
                <span className={s.label}>{label}</span>
                <span className={s.fixed}>{keys}</span>
              </div>
            ))}
          </section>
        ))}
      </div>
      {groups.length + fixed.length === 0 ? (
        <p className={s.empty}>No shortcut is called that.</p>
      ) : null}
      {/* Always there, as a region that appears with its text is not read out. */}
      <span role="status" className={s.spoken}>
        {waiting && !message
          ? "Press the new keys, or Escape to leave it"
          : [spoken, message?.text].filter(Boolean).join(". ")}
      </span>
    </Dialog>
  );
};
