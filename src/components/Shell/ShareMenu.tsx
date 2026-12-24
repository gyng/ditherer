import { Fragment } from "react";
import { Button, Icon, Menu, MenuItem, MenuSeparator } from "@src/ui";
import type { Command } from "./commands";

const SECTIONS = [
  ["link", "copy-image"],
  ["share-link", "share-image"],
  ["export", "batch", "separations"],
  ["project-file", "project-file-as"],
];

/** The Share group of the Menu, behind a button of its own. */
export const ShareMenu = ({ commands, className }: { commands: Command[]; className?: string }) => {
  const sections = SECTIONS.map((ids) =>
    ids.flatMap((id) => commands.find((command) => command.id === id) ?? []),
  ).filter((section) => section.length > 0);
  return (
    <Menu
      label="Share"
      trigger={
        <Button className={className}>
          <Icon name="share" />
          Share
        </Button>
      }
    >
      {sections.map((section, index) => (
        <Fragment key={section[0].id}>
          {index > 0 ? <MenuSeparator /> : null}
          {section.map(({ id, label, run, disabled }) => (
            <MenuItem key={id} onSelect={() => run?.()} disabled={disabled}>
              {label}
            </MenuItem>
          ))}
        </Fragment>
      ))}
    </Menu>
  );
};
