import { t } from "@src/i18n";
import type { Command } from "./commands";
import { useId, useRef, useState, type ReactNode, type RefObject } from "react";
import { Button, Dialog, Field, Switch } from "@src/ui";
import { webMCPOn } from "@src/webmcp";
import { useShortcuts, withKey } from "utils/shortcuts";
import { THEMES } from "@src/ui/skin";
import type { ShellApp } from "./types";
import { version } from "../../../package.json";
import s from "./SettingsDialog.module.css";

export const REPOSITORY_URL = "https://github.com/gyng/ditherer/";
export const CHANGES_URL = `${REPOSITORY_URL}blob/main/CHANGELOG.md`;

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
      <legend className={s.legend}>{t(group)}</legend>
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
          <span className={s.name}>{t(theme.label)}</span>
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

function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section className={s.section} aria-labelledby={id}>
      <h3 id={id} className={s.title}>
        {title}
      </h3>
      {children}
    </section>
  );
}

export const SettingsDialog = ({
  commands,
  focusTheme,
  app,
  onAbout,
  onShortcuts,
  onStartup,
  onClose,
}: {
  commands: Command[];
  focusTheme: boolean;
  app: ShellApp;
  onAbout: () => void;
  onShortcuts: () => void;
  onStartup: () => void;
  onClose: () => void;
}) => {
  useShortcuts();
  const selectedRef = useRef<HTMLInputElement>(null);
  const switches = (...ids: string[]) =>
    ids.map((id) => {
      const command = commands.find((entry) => entry.id === id);
      if (command?.checked === undefined || !command.run) return null;
      const { label, checked, run, hint } = command;
      return (
        <Field key={id} label={label} hint={hint}>
          <Switch
            tip={command.shortcut ? withKey(label, id) : undefined}
            label={label}
            checked={checked}
            onChange={run}
          />
        </Field>
      );
    });
  return (
    <Dialog
      title={t("Settings")}
      docked
      onClose={onClose}
      initialFocusRef={focusTheme ? selectedRef : undefined}
    >
      <Section title={t("General")}>
        {switches("auto", "fade-filters")}
        <Field label={t("Startup picture")}>
          <Button
            data-tip={withKey(t("Startup picture"), "startup-picture")}
            onClick={onStartup}
            aria-label={t("Change startup picture")}
          >
            {t("Change")}
          </Button>
        </Field>
        <Field label={t("Keyboard shortcuts")}>
          <Button
            data-tip={withKey(t("Keyboard shortcuts"), "shortcuts")}
            onClick={onShortcuts}
            aria-label={t("Change keyboard shortcuts")}
          >
            {t("Change")}
          </Button>
        </Field>
      </Section>
      <Section title={t("Filter list")}>
        {switches(
          "filter-compact",
          "filter-pictures",
          "filter-numbers",
          "filter-eyes",
          "filter-timings",
        )}
      </Section>
      <Section title={t("Performance")}>{switches("wasm", "webgl", "webgpu")}</Section>
      <Section title={t("Archives")}>{switches("archive-palettes", "archive-filters")}</Section>
      <Section title={t("Browser access")}>
        <WebMCPSwitch app={app} onAbout={onAbout} />
      </Section>
      <Section title={t("Themes")}>
        <ThemePicker value={app.theme} onChange={app.changeTheme} selectedRef={selectedRef} />
      </Section>
      <Section title={t("About")}>
        <Field label={t("Version")}>
          <a href={CHANGES_URL} target="_blank" rel="noopener noreferrer" className={s.link}>
            {t("{version} · Changelog", { version })}
          </a>
        </Field>
        <Field label={t("Source code")}>
          <a href={REPOSITORY_URL} target="_blank" rel="noopener noreferrer" className={s.link}>
            {t("GitHub")}
          </a>
        </Field>
      </Section>
    </Dialog>
  );
};

export const webMCPLabel = ({ phase, registered, total }: ShellApp["webMCPStatus"]) =>
  ({
    unsupported: t("Off · Unavailable in this browser"),
    off: t("Off"),
    registering: t("Connecting…"),
    ready: t("Ready · {registered} tools", { registered }),
    partial: t("Partly ready · {registered} of {total} tools", { registered, total }),
    error: t("Failed to register tools"),
  })[phase];

const liveHelp = `An AI agent in your browser can set the tempo, switch looks and clips, move filter settings and start automatic play, even without sound.

Turn on WebMCP and ask a compatible browser agent to use this tab. Try “Run a silent show at 120 BPM. Cycle through three presets, changing every four bars.”

Take over stops the agent from running the show. Turning off WebMCP cuts off its access to Ditherer. Live cues leave your project unchanged.`;

export const WebMCPSwitch = ({
  app,
  onAbout,
  live = false,
}: {
  app: Pick<ShellApp, "webMCPStatus" | "setWebMCP">;
  onAbout: () => void;
  live?: boolean;
}) => {
  useShortcuts();
  const status = app.webMCPStatus;
  return (
    <div>
      <Field
        label={t("WebMCP")}
        hint={live ? t(liveHelp) : undefined}
        extra={live ? { label: t("Full WebMCP help"), run: onAbout } : undefined}
      >
        <div data-tip={status.supported ? withKey(t("Toggle WebMCP"), "webmcp-toggle") : undefined}>
          <Switch
            label={t("WebMCP")}
            checked={webMCPOn(status)}
            disabled={!status.supported}
            onChange={app.setWebMCP}
          />
        </div>
      </Field>
      <div className={s.access}>
        <span aria-live="polite">{webMCPLabel(status)}</span>
        {!live && <Button onClick={onAbout}>{t("About WebMCP")}</Button>}
      </div>
    </div>
  );
};
