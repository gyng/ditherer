import { getLanguage, t } from "@src/i18n";
import { ariaKeys, shortcutLabel, withKey } from "utils/shortcuts";
import { useState, type RefObject } from "react";
import { Command as Cmdk } from "cmdk";
import { Button, Dialog, Popover } from "@src/ui";
import { cx } from "@src/ui/cx";
import { Icon, type IconName } from "@src/ui/Icon";
import type { Choice, Command, CommandGroup } from "./commands";
import { MENU_GROUPS, type MenuGroup } from "./menuGroups";
import { ScaleControl } from "./ScaleControl";
import s from "./CommandMenu.module.css";

type CommandMenuProps = {
  commands: Command[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  triggerRef: RefObject<HTMLButtonElement | null>;
  /** A command to open straight away, for the notice in the line. */
  start?: string | null;
};

const MAX_RESULTS = 40;
const QUICK_ACTIONS = [
  "add-filter",
  "replace-filter",
  "looks",
  "open",
  "drawings",
  "export",
  "settings",
  "shortcuts",
];
const groupIcons: Record<MenuGroup, IconName> = {
  File: "folder",
  Edit: "pencil",
  Looks: "look",
  Processing: "filters",
  View: "eye",
  "Audio & Live": "mixer",
  Share: "share",
  Settings: "gear",
  Help: "info",
};

// Keep related actions together when browsing. Search results stay compact.
const startsSection = new Set([
  "drawings",
  "camera",
  "example-image",
  "export-json",
  "add-filter",
  "draw",
  "save-chain",
  "grayscale",
  "command-bar",
  "filter-compact",
  "filters-panel",
  "live-panel",
  "export",
  "changelog",
]);

const labelOf = ({ label, named }: Choice) => (named ? label : t(label));

const search = (commands: Command[], query: string) => {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const score = (command: Command) => {
    const label = command.label.toLowerCase();
    const text =
      // The id is close to the English label, for those who know the app by that.
      `${label} ${getLanguage() === "en" ? "" : command.id.replace(/-/g, " ")} ${t(command.group)} ${command.group} ${command.group === "File" ? "source" : ""} ${command.keywords ?? ""}`.toLowerCase();
    if (!words.every((word) => text.includes(word))) return 0;
    const start =
      label === query.trim().toLowerCase()
        ? 8
        : label.startsWith(words[0])
          ? 4
          : label.includes(words[0])
            ? 2
            : 1;
    return start + (command.group === "Filter" ? 0 : 1);
  };
  return commands
    .map((command) => ({ command, rank: score(command) }))
    .filter(({ rank }) => rank > 0)
    .sort((a, b) => b.rank - a.rank)
    .slice(0, MAX_RESULTS)
    .map(({ command }) => command);
};

const opensMore = (command: Command) => Boolean(command.choices || command.range);

/** What a group does instead of listing its commands, if it does. */
const shortcutOf = (commands: Command[], group: CommandGroup) => {
  const members = commands.filter((command) => command.group === group);
  // Settings has its own dialog; its commands stay searchable.
  return (
    members.find((command) => command.id === "settings") ??
    (members.length === 1 ? members[0] : undefined)
  );
};

const opensGroup = (commands: Command[], group: CommandGroup) => {
  const shortcut = shortcutOf(commands, group);
  return !shortcut || opensMore(shortcut);
};

const Panel = ({
  commands,
  start = null,
  bar = false,
  close,
}: {
  commands: Command[];
  start?: string | null;
  bar?: boolean;
  close: () => void;
}) => {
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState<CommandGroup | null>(null);
  const [openId, setOpenId] = useState<string | null>(start);
  const [highlighted, setHighlighted] = useState("");
  const opened = commands.find((command) => command.id === openId);

  const back = () => {
    setQuery("");
    if (openId) setOpenId(null);
    else setGroup(null);
  };

  const select = (command: Command) => {
    if (opensMore(command)) {
      setOpenId(command.id);
      if (!bar) setGroup(command.group);
      setQuery("");
      return;
    }
    if (bar || !command.stay) close();
    command.run?.();
  };

  if (opened?.range) {
    return (
      <div className={s.range}>
        <Button className={s.back} onClick={back} autoFocus>
          {t("Back")}
        </Button>
        <ScaleControl label={opened.label} hint={opened.hint} range={opened.range} />
      </div>
    );
  }

  const atRoot = group === null && !opened;
  const results = opened
    ? null
    : query.trim()
      ? search(commands, query.trim())
      : bar
        ? QUICK_ACTIONS.flatMap((id) => commands.find((entry) => entry.id === id) ?? [])
        : null;
  const choices = opened?.choices?.options.filter((option) =>
    labelOf(option).toLowerCase().includes(query.toLowerCase()),
  );
  const listed =
    results ?? commands.filter((command) => command.group === group && !command.searchOnly);
  const values = choices
    ? choices.map((option) => option.value)
    : !group && !opened && !results
      ? MENU_GROUPS
      : listed.filter((command) => !command.disabled).map((command) => command.id);
  // cmdk leaves nothing highlighted when the whole list is swapped.
  const value = (values as string[]).includes(highlighted) ? highlighted : (values[0] ?? "");

  return (
    <Cmdk
      // cmdk keeps announcing the old list's item unless each view mounts afresh.
      key={openId ?? group ?? "root"}
      className={s.menu}
      shouldFilter={false}
      loop
      label={bar ? t("Search commands and filters") : t("Search menu")}
      value={value}
      onValueChange={setHighlighted}
    >
      <div className={s.head}>
        {bar && atRoot && <Icon name="search" />}
        {atRoot ? null : (
          <Button className={s.back} onClick={back}>
            {t("Back")}
          </Button>
        )}
        <Cmdk.Input
          className={s.input}
          value={query}
          onValueChange={setQuery}
          placeholder={
            opened
              ? t("Search {label}", { label: opened.label.toLowerCase() })
              : ((group && t(group)) ??
                (bar ? t("Search commands and filters…") : t("Search everything")))
          }
          onKeyDown={(event) => {
            if (!query && !atRoot && (event.key === "Backspace" || event.key === "ArrowLeft")) {
              event.preventDefault();
              back();
            }
          }}
          autoFocus
        />
        {atRoot && !query && (
          <kbd className={s.quiet}>{shortcutLabel(bar ? "command-bar" : "menu")}</kbd>
        )}
      </div>
      <Cmdk.List className={s.list}>
        <Cmdk.Empty className={s.empty}>{t("Nothing matches")}</Cmdk.Empty>
        {choices
          ? choices.map((option) => (
              <Cmdk.Item
                key={option.value}
                value={option.value}
                className={s.item}
                data-part="item"
                onSelect={() => {
                  close();
                  opened?.choices?.pick(option.value);
                }}
              >
                <span>{labelOf(option)}</span>
                {opened?.choices?.selected === option.value ? (
                  <span className={s.quiet}>{t("Current")}</span>
                ) : option.mark ? (
                  <span className={s.quiet}>{option.mark}</span>
                ) : null}
              </Cmdk.Item>
            ))
          : !group && !opened && !results
            ? MENU_GROUPS.map((name) => (
                <Cmdk.Item
                  key={name}
                  data-divider={name === "Audio & Live" || name === "Settings" || undefined}
                  value={name}
                  className={s.item}
                  data-part="item"
                  onSelect={() => {
                    const shortcut = shortcutOf(commands, name);
                    if (shortcut) select(shortcut);
                    else setGroup(name);
                  }}
                >
                  <span className={s.groupLabel}>
                    <Icon name={groupIcons[name]} />
                    {t(name)}
                  </span>
                  {opensGroup(commands, name) ? <Icon name="right" /> : null}
                </Cmdk.Item>
              ))
            : listed.map((command) =>
                command.run || command.choices || command.range ? (
                  <Cmdk.Item
                    key={command.id}
                    value={command.id}
                    data-divider={(!results && startsSection.has(command.id)) || undefined}
                    className={s.item}
                    data-part="item"
                    disabled={command.disabled ?? false}
                    onSelect={() => select(command)}
                  >
                    <span className={s.label}>
                      {command.label}
                      {command.hint && !results ? (
                        <span className={s.hint}>{command.hint}</span>
                      ) : null}
                    </span>
                    <span className={s.quiet}>
                      {command.value ?? (results && !command.shortcut ? t(command.group) : null)}
                      {command.value && command.shortcut ? " · " : null}
                      {command.shortcut ? <kbd>{command.shortcut}</kbd> : null}
                    </span>
                    {opensMore(command) ? <Icon name="right" /> : null}
                  </Cmdk.Item>
                ) : results ? null : (
                  <div key={command.id} className={s.reading}>
                    <span>{command.label}</span>
                    <span>{command.value}</span>
                  </div>
                ),
              )}
      </Cmdk.List>
    </Cmdk>
  );
};

export function CommandBar({ commands, close }: { commands: Command[]; close: () => void }) {
  return (
    <Dialog title={t("Command bar")} onClose={close}>
      <div className={s.bar}>
        <Panel
          bar
          commands={commands.filter(
            ({ id, run, choices, range }) => id !== "command-bar" && (run || choices || range),
          )}
          close={close}
        />
        <div className={s.help} aria-hidden="true">
          <span>{t("↑ ↓ Navigate")}</span>
          <span>{t("↵ Select")}</span>
          <span>{t("Esc Close")}</span>
        </div>
      </div>
    </Dialog>
  );
}

export const CommandMenu = ({
  commands,
  open,
  onOpenChange,
  triggerRef,
  start = null,
}: CommandMenuProps) => {
  return (
    <Popover
      label={t("Menu")}
      side="top"
      align="end"
      open={open}
      onOpenChange={onOpenChange}
      trigger={
        <Button
          ref={triggerRef}
          className={cx(s.trigger, s.menuButton)}
          aria-label={t("Menu")}
          data-tip={withKey(t("Menu"), "menu")}
          aria-keyshortcuts={ariaKeys("menu")}
        >
          <Icon name="menu" />
          <span className={s.menuLabel}>{t("Menu")}</span>
        </Button>
      }
    >
      <Panel
        commands={commands}
        start={start}
        close={() => {
          // Before the command runs, so a dialog it opens returns focus here.
          triggerRef.current?.focus();
          onOpenChange(false);
        }}
      />
    </Popover>
  );
};
