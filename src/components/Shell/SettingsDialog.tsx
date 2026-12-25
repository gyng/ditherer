import { useId, useRef, useState, type RefObject } from "react";
import { useFilter } from "context/useFilter";
import { Button, Dialog, Field, Switch } from "@src/ui";
import { THEMES } from "@src/ui/skin";
import type { ShellApp } from "./types";
import { version } from "../../../package.json";
import s from "./SettingsDialog.module.css";

export const REPOSITORY_URL = "https://github.com/gyng/ditherer/";
/** There is no changelog file, so the history of changes stands in for it. */
const CHANGES_URL = `${REPOSITORY_URL}commits/master/`;

const groups = [...new Set(THEMES.map((theme) => theme.group))];

/** Each choice is drawn in its own theme's colors. */
export const ThemePicker = ({
  value,
  onChange,
  selectedRef,
}: {
  value: string;
  onChange: (theme: string) => void;
  selectedRef?: RefObject<HTMLInputElement | null>;
}) => {
  const id = useId();
  // Shows the choice at once: the page takes it over a moment later, as it fades.
  const [picked, setPicked] = useState(value);
  return groups.map((group) => (
    <fieldset key={group} className={s.group}>
      <legend className={s.legend}>{group}</legend>
      {THEMES.filter((theme) => theme.group === group).map((theme) => (
        <label
          key={theme.value}
          className={s.theme}
          data-skin={theme.skin}
          data-theme={theme.value}
        >
          <input
            type="radio"
            ref={theme.value === value ? selectedRef : undefined}
            name={id}
            className={s.radio}
            checked={theme.value === picked}
            onChange={() => {
              setPicked(theme.value);
              onChange(theme.value);
            }}
          />
          <span className={s.name}>{theme.label}</span>
          <span className={s.colors} aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
        </label>
      ))}
    </fieldset>
  ));
};

export const SettingsDialog = ({
  app,
  onAbout,
  onShortcuts,
  onClose,
}: {
  app: ShellApp;
  onAbout: () => void;
  onShortcuts: () => void;
  onClose: () => void;
}) => {
  const { state, actions } = useFilter();
  const selectedRef = useRef<HTMLInputElement>(null);
  const toggle = (label: string, checked: boolean, onChange: (on: boolean) => void) => (
    <Field label={label}>
      <Switch label={label} checked={checked} onChange={onChange} />
    </Field>
  );
  return (
    <Dialog title="Settings" docked onClose={onClose} initialFocusRef={selectedRef}>
      <ThemePicker value={app.theme} onChange={app.changeTheme} selectedRef={selectedRef} />
      <div className={s.preferences}>
        {toggle("Apply automatically", state.realtimeFiltering, actions.setRealtimeFiltering)}
        {toggle("WASM acceleration", state.wasmAcceleration, actions.setWasmAcceleration)}
        {toggle("WebGL acceleration", state.webglAcceleration, actions.setWebglAcceleration)}
        <Field label="Keyboard shortcuts">
          <Button onClick={onShortcuts} aria-label="Change keyboard shortcuts">
            Change
          </Button>
        </Field>
        <Field label="WebMCP">
          <Button onClick={onAbout} aria-label={`WebMCP, ${webMCPLabel(app.webMCPStatus)}`}>
            {webMCPLabel(app.webMCPStatus)}
          </Button>
        </Field>
        <Field label="Version">
          <a href={CHANGES_URL} target="_blank" rel="noopener noreferrer" className={s.link}>
            {version}, see what changed
          </a>
        </Field>
        <Field label="Source code">
          <a href={REPOSITORY_URL} target="_blank" rel="noopener noreferrer" className={s.link}>
            GitHub
          </a>
        </Field>
      </div>
    </Dialog>
  );
};

export const webMCPLabel = (status: ShellApp["webMCPStatus"]) =>
  ({ unsupported: "Unavailable", registering: "Starting", ready: "Ready" })[
    status.phase as string
  ] ?? "Partly ready";
