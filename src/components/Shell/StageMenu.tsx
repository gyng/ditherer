import { t } from "@src/i18n";
import { ContextMenu, MenuItem, MenuSeparator, type useContextMenu } from "@src/ui";
import { Fragment } from "react";
import type { Command } from "./commands";

/** What makes sense on the picture itself, by the ids of the Menu's commands. */
const SECTIONS = [
  ["zoom-in", "zoom-out", "zoom-fit", "zoom-actual"],
  ["compare", "side-by-side", "fullscreen"],
  ["copy-image", "export", "output-to-input"],
];

export const StageMenu = ({
  menu,
  commands,
}: {
  menu: ReturnType<typeof useContextMenu<null>>;
  commands: Command[];
}) =>
  menu.at ? (
    <ContextMenu at={menu.at} onClose={menu.close} label={t("Image actions")}>
      {SECTIONS.map((ids, index) => (
        <Fragment key={ids[0]}>
          {index > 0 ? <MenuSeparator /> : null}
          {ids.map((id) => {
            const command = commands.find((one) => one.id === id);
            return command?.run ? (
              <MenuItem
                key={id}
                onSelect={command.run}
                disabled={command.disabled}
                shortcut={command.value ?? command.shortcut}
              >
                {command.label}
              </MenuItem>
            ) : null;
          })}
        </Fragment>
      ))}
    </ContextMenu>
  ) : null;
