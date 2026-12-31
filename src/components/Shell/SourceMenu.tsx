import { t } from "@src/i18n";
import { Fragment, type RefObject } from "react";
import { Button, Icon, Menu, MenuChoice, MenuItem, MenuSeparator } from "@src/ui";
import { Caret } from "@src/ui/Caret";
import type { Command } from "./commands";
import type { LocalFiles } from "./useLocalFiles";
import s from "./styles.module.css";

const LIVE = ["live-stop", "camera-mirror", "camera-switch"];
const SECTIONS = [
  ["paste", "camera", "live"],
  ["example-image", "example-video"],
  ["new-canvas", "drawings"],
];

/** Everything a picture can come from, behind the name of the one that is open. */
export const SourceMenu = ({
  commands,
  files,
  name,
  buttonRef,
}: {
  commands: Command[];
  files: LocalFiles;
  name: string | null;
  buttonRef: RefObject<HTMLButtonElement | null>;
}) => {
  const pick = (ids: string[]) =>
    ids.flatMap((id) => commands.find((command) => command.id === id) ?? []);
  const item = ({ id, label, value, run, choices, disabled, shortcut }: Command) =>
    choices ? (
      <MenuChoice
        key={id}
        label={label}
        value={choices.selected ?? ""}
        options={choices.options}
        onChange={choices.pick}
      />
    ) : (
      <MenuItem key={id} onSelect={() => run?.()} disabled={disabled} shortcut={shortcut}>
        {LIVE.includes(id) && value ? `${label}: ${value}` : label}
      </MenuItem>
    );
  const live = pick(LIVE);
  return (
    <Menu
      label={t("Source")}
      align="start"
      trigger={
        <Button
          ref={buttonRef}
          variant="solid"
          className={s.file}
          id="source"
          aria-label={name ? t("Source, {name}", { name }) : t("Open a source")}
        >
          <Icon name="open" />
          <span className={s.fileName}>{name ?? t("Open")}</span>
          <Caret />
        </Button>
      }
    >
      {live.map(item)}
      {live.length > 0 ? <MenuSeparator /> : null}
      {pick(["open"]).map((command) => item({ ...command, label: t("Open file") }))}
      {files.recent.length > 0 ? <MenuSeparator /> : null}
      {files.recent.map((file) => (
        <MenuItem key={file.id} onSelect={() => files.openRecent(file)}>
          <span className={s.recent}>{file.name}</span>
        </MenuItem>
      ))}
      {files.recent.length > 0 ? (
        <MenuItem onSelect={files.clear}>{t("Clear recent files")}</MenuItem>
      ) : null}
      {SECTIONS.map((ids) => (
        <Fragment key={ids[0]}>
          <MenuSeparator />
          {pick(ids).map(item)}
        </Fragment>
      ))}
    </Menu>
  );
};
