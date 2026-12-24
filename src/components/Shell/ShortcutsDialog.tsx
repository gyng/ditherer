import { useEffect, useRef, useState } from "react";
import { Button, Dialog, IconButton } from "@src/ui";
import { cx } from "@src/ui/cx";
import {
  comboLabel,
  comboOf,
  isChanged,
  keysOf,
  refusalOf,
  resetShortcuts,
  setShortcut,
  SHORTCUT_GROUPS,
  useShortcuts,
} from "utils/shortcuts";
import s from "./ShortcutsDialog.module.css";

/** What cannot be changed, as it is part of how something is held or typed. */
const FIXED = [
  { label: "Pan", keys: "Space + drag" },
  { label: "Straight line, or a square", keys: "Shift + draw" },
  { label: "Take a color from the picture", keys: `${comboLabel("Alt+")} click` },
  { label: "Paste a picture", keys: comboLabel("Mod+V") },
];

/** Every shortcut. Press one, then the keys it should have. */
export const ShortcutsDialog = ({ onClose }: { onClose: () => void }) => {
  useShortcuts();
  const [waiting, setWaiting] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const waitingRef = useRef(waiting);
  waitingRef.current = waiting;

  useEffect(() => {
    if (!waiting) return;
    // First of all, so that the window does not close and no other shortcut runs.
    const onKeyDown = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.key === "Escape") {
        setWaiting(null);
        setMessage("");
        return;
      }
      const combo = comboOf(event);
      if (!combo) return;
      const refusal = refusalOf(combo, waiting);
      if (refusal) {
        setMessage(`${comboLabel(combo)}: ${refusal}`);
        return;
      }
      const before = setShortcut(waiting, combo);
      setMessage(before ? `${comboLabel(combo)} was for ${before.label}, which has lost it` : "");
      setWaiting(null);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [waiting]);

  const anyChanged = SHORTCUT_GROUPS.some(({ shortcuts }) =>
    shortcuts.some(({ id }) => isChanged(id)),
  );
  return (
    <Dialog
      title="Keyboard shortcuts"
      size="medium"
      onClose={onClose}
      footer={
        <>
          <span className={s.message} role="status">
            {message || (waiting ? "Press the new keys, or Escape to leave it" : "")}
          </span>
          <Button
            disabled={!anyChanged}
            onClick={() => {
              resetShortcuts();
              setMessage("");
            }}
          >
            Reset all
          </Button>
        </>
      }
    >
      <div className={s.groups}>
        {SHORTCUT_GROUPS.map(({ label: group, shortcuts }) => (
          <section key={group} aria-label={group}>
            <h3 className={s.group}>{group}</h3>
            {shortcuts.map(({ id, label }) => {
              const keys = keysOf(id);
              const isWaiting = waiting === id;
              return (
                <div key={id} className={s.row}>
                  <span className={s.label}>{label}</span>
                  {keys.length > 0 ? (
                    <IconButton
                      icon="close"
                      tip=""
                      className={s.clear}
                      label={`Remove the shortcut of ${label}`}
                      onClick={() => {
                        setShortcut(id, null);
                        setMessage("");
                      }}
                    />
                  ) : null}
                  <button
                    type="button"
                    className={cx(s.keys, isWaiting && s.waiting)}
                    aria-label={`${label}: ${isWaiting ? "press the new keys" : keys.map(comboLabel).join(" or ") || "no shortcut"}`}
                    onClick={() => {
                      setMessage("");
                      setWaiting(isWaiting ? null : id);
                    }}
                    onBlur={() => {
                      if (waitingRef.current === id) setWaiting(null);
                    }}
                  >
                    {isWaiting ? (
                      <kbd>…</kbd>
                    ) : keys.length > 0 ? (
                      keys.map((key) => <kbd key={key}>{comboLabel(key)}</kbd>)
                    ) : (
                      <span className={s.none}>Set</span>
                    )}
                  </button>
                </div>
              );
            })}
          </section>
        ))}
        <section aria-label="With the mouse">
          <h3 className={s.group}>With the mouse</h3>
          {FIXED.map(({ label, keys }) => (
            <div key={label} className={s.row}>
              <span className={s.label}>{label}</span>
              <span className={s.fixed}>{keys}</span>
            </div>
          ))}
        </section>
      </div>
    </Dialog>
  );
};
