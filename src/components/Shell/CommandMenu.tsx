import { ariaKeys } from "utils/shortcuts";
import { useRef, useState, type RefObject } from "react";
import { Command as Cmdk } from "cmdk";
import { Button, Popover } from "@src/ui";
import useMediaQuery from "@src/hooks/useMediaQuery";
import { cx } from "@src/ui/cx";
import { Icon } from "@src/ui/Icon";
import { MENU_GROUPS, type Command, type CommandGroup } from "./commands";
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
/** These have buttons beside the wide menu. */
const WITH_BUTTONS: CommandGroup[] = ["Audio", "Slideshow", "Share"];

const search = (commands: Command[], query: string) => {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const score = (command: Command) => {
    const label = command.label.toLowerCase();
    const text = `${label} ${command.group} ${command.keywords ?? ""}`.toLowerCase();
    if (!words.every((word) => text.includes(word))) return 0;
    const start = label.startsWith(words[0]) ? 4 : label.includes(words[0]) ? 2 : 1;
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
    members.find((command) => command.id === "theme") ??
    (members.length === 1 ? members[0] : undefined)
  );
};

const opensGroup = (commands: Command[], group: CommandGroup) => {
  const shortcut = shortcutOf(commands, group);
  return !shortcut || opensMore(shortcut);
};

const Panel = ({
  commands: all,
  start = null,
  home = null,
  close,
}: {
  commands: Command[];
  start?: string | null;
  /** Shows only this group, where it has a button of its own. */
  home?: CommandGroup | null;
  close: () => void;
}) => {
  const commands = home ? all.filter((command) => command.group === home) : all;
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState<CommandGroup | null>(home);
  const [openId, setOpenId] = useState<string | null>(start);
  const [highlighted, setHighlighted] = useState("");
  const opened = commands.find((command) => command.id === openId);

  const back = () => {
    setQuery("");
    if (openId) setOpenId(null);
    else setGroup(home);
  };

  const select = (command: Command) => {
    if (opensMore(command)) {
      setOpenId(command.id);
      setGroup(command.group);
      setQuery("");
      return;
    }
    if (!command.stay) close();
    command.run?.();
  };

  if (opened?.range) {
    return (
      <div className={s.range}>
        <Button className={s.back} onClick={back} autoFocus>
          Back
        </Button>
        <ScaleControl label={opened.label} hint={opened.hint} range={opened.range} />
      </div>
    );
  }

  const atRoot = group === home && !opened;
  const results = query && !opened ? search(commands, query) : null;
  const choices = opened?.choices?.options.filter((option) =>
    option.label.toLowerCase().includes(query.toLowerCase()),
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
      label="Search menu"
      value={value}
      onValueChange={setHighlighted}
    >
      <div className={s.head}>
        {atRoot ? null : (
          <Button className={s.back} onClick={back}>
            Back
          </Button>
        )}
        <Cmdk.Input
          className={s.input}
          value={query}
          onValueChange={setQuery}
          placeholder={
            opened ? `Search ${opened.label.toLowerCase()}` : (group ?? "Search everything")
          }
          onKeyDown={(event) => {
            if (!query && !atRoot && (event.key === "Backspace" || event.key === "ArrowLeft")) {
              event.preventDefault();
              back();
            }
          }}
          autoFocus
        />
        {atRoot && !home && !query ? <kbd className={s.quiet}>/</kbd> : null}
      </div>
      <Cmdk.List className={s.list}>
        <Cmdk.Empty className={s.empty}>Nothing matches</Cmdk.Empty>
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
                <span>{option.label}</span>
                {opened?.choices?.selected === option.value ? (
                  <span className={s.quiet}>Current</span>
                ) : null}
              </Cmdk.Item>
            ))
          : !group && !opened && !results
            ? MENU_GROUPS.map((name) => (
                <Cmdk.Item
                  key={name}
                  value={name}
                  className={s.item}
                  data-part="item"
                  onSelect={() => {
                    const shortcut = shortcutOf(commands, name);
                    if (shortcut) select(shortcut);
                    else setGroup(name);
                  }}
                >
                  {name}
                  {opensGroup(commands, name) ? <Icon name="right" /> : null}
                </Cmdk.Item>
              ))
            : listed.map((command) =>
                command.run || command.choices || command.range ? (
                  <Cmdk.Item
                    key={command.id}
                    value={command.id}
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
                      {command.value ?? command.shortcut ?? (results ? command.group : null)}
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

/** One group of the menu, opened from its own button where there is room for it. */
const GroupMenu = ({ commands, group }: { commands: Command[]; group: CommandGroup }) => {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const shortcut = shortcutOf(commands, group);
  if (shortcut && !opensMore(shortcut))
    return (
      <Button className={s.trigger} onClick={shortcut.run}>
        {group}
      </Button>
    );
  return (
    <Popover
      label={group}
      side="top"
      align="end"
      open={open}
      onOpenChange={setOpen}
      trigger={
        <Button ref={triggerRef} className={s.trigger}>
          {group}
        </Button>
      }
    >
      <Panel
        commands={commands}
        home={group}
        close={() => {
          triggerRef.current?.focus();
          setOpen(false);
        }}
      />
    </Popover>
  );
};

export const CommandMenu = ({
  commands,
  open,
  onOpenChange,
  triggerRef,
  start = null,
}: CommandMenuProps) => {
  const wide = useMediaQuery("(min-width: 1500px)");
  return (
    <>
      {wide
        ? MENU_GROUPS.filter((group) => !WITH_BUTTONS.includes(group)).map((group) => (
            <GroupMenu key={group} commands={commands} group={group} />
          ))
        : null}
      <Popover
        label="Menu"
        side="top"
        align="end"
        open={open}
        onOpenChange={onOpenChange}
        trigger={
          <Button
            ref={triggerRef}
            className={cx(s.trigger, s.menuButton)}
            aria-label="Menu"
            data-tip={wide ? "Search everything" : undefined}
            aria-keyshortcuts={ariaKeys("menu")}
          >
            <Icon name="menu" />
            {wide ? null : <span className={s.menuLabel}>Menu</span>}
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
    </>
  );
};
