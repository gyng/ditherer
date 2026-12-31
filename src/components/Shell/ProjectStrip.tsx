import { t } from "@src/i18n";
import { useEffect, useRef } from "react";
import {
  Button,
  ContextMenu,
  IconButton,
  Menu,
  MenuItem,
  MenuSeparator,
  ProgressBar,
  useContextMenu,
} from "@src/ui";
import { enter } from "@src/ui/enter";
import { hasMotion, springEasing } from "@src/ui/spring";
import { Picture } from "./Drawings";
import type { ShellApp } from "./types";
import type { ProjectExport } from "./useProjectExport";
import s from "./ProjectStrip.module.css";

const POP = springEasing({ stiffness: 520, damping: 18 });

/** Under the stage while a project is open: its pictures, to go between and add to. */
export const ProjectStrip = ({
  drawings,
  exporting,
  onAdd,
  say,
}: {
  drawings: ShellApp["media"]["drawings"];
  exporting: ProjectExport;
  onAdd: () => void;
  say: (message: string) => void;
}) => {
  const { title, pictures, openId } = drawings;
  const listRef = useRef<HTMLDivElement>(null);
  const menu = useContextMenu<string>();
  const at = pictures.findIndex(({ id }) => id === openId);
  const knownRef = useRef(openId);
  useEffect(() => {
    const list = listRef.current;
    const chosen = list?.children[at];
    if (!list || !(chosen instanceof HTMLElement)) return;
    // Only the list moves, and not the page around it.
    const past = chosen.offsetLeft + chosen.offsetWidth - list.clientWidth + 8;
    if (chosen.offsetLeft - 8 < list.scrollLeft) list.scrollLeft = chosen.offsetLeft - 8;
    else if (past > list.scrollLeft) list.scrollLeft = past;
    if (knownRef.current !== openId && hasMotion(chosen))
      chosen.animate?.([{ scale: 0.9 }, { scale: 1 }], POP);
    knownRef.current = openId;
  }, [at, openId]);
  const chosen = menu.at && pictures.findIndex(({ id }) => id === menu.at?.target);
  const isBusy = exporting.progress !== null;
  return (
    <div className={s.strip} data-part="bar" role="region" aria-label={t("Project")}>
      <span className={s.title}>{title}</span>
      <div ref={listRef} className={s.list} role="group" aria-label={t("Pictures")} data-long-press>
        {pictures.map(({ id, name, thumbnail }) => (
          <button
            key={id}
            ref={enter}
            type="button"
            className={s.item}
            aria-label={name}
            aria-pressed={id === openId}
            disabled={isBusy}
            onContextMenu={(event) => menu.open(event, id)}
            onClick={() => {
              if (id === openId) return;
              void drawings
                .open(id)
                .then(
                  (opened) => opened === false && say(t("{name} could not be opened", { name })),
                );
            }}
          >
            <Picture blob={thumbnail} />
            <span>{name}</span>
          </button>
        ))}
      </div>
      <IconButton icon="plus" label={t("Add pictures")} disabled={isBusy} onClick={onAdd} />
      {exporting.progress ? (
        <span className={s.progress}>
          <ProgressBar
            label={t("Pictures exported")}
            value={exporting.progress.done / exporting.progress.total}
          />
          <Button onClick={exporting.stop}>{t("Stop")}</Button>
        </span>
      ) : (
        <Menu
          label={t("Project actions")}
          trigger={<IconButton icon="more" label={t("Project actions")} tip="" />}
        >
          <MenuItem disabled={pictures.length === 0} onSelect={exporting.start}>
            {t("Export all pictures")}
          </MenuItem>
          <MenuSeparator />
          <MenuItem onSelect={() => void drawings.closeProject()}>{t("Close project")}</MenuItem>
        </Menu>
      )}
      {menu.at && chosen !== null && chosen >= 0 ? (
        <ContextMenu
          at={menu.at}
          onClose={menu.close}
          label={t("{name} actions", { name: pictures[chosen].name })}
        >
          <MenuItem
            disabled={chosen === 0}
            onSelect={() => void drawings.movePicture(pictures[chosen].id, -1)}
          >
            {t("Move earlier")}
          </MenuItem>
          <MenuItem
            disabled={chosen === pictures.length - 1}
            onSelect={() => void drawings.movePicture(pictures[chosen].id, 1)}
          >
            {t("Move later")}
          </MenuItem>
          <MenuSeparator />
          <MenuItem
            disabled={pictures.length < 2}
            onSelect={() => {
              const { id, name } = pictures[chosen];
              void drawings
                .removePicture(id)
                .then((removed) =>
                  say(
                    removed
                      ? t("{name} is now in Recent drawings", { name })
                      : t("{name} could not be removed", { name }),
                  ),
                );
            }}
          >
            {t("Take out of project")}
          </MenuItem>
        </ContextMenu>
      ) : null}
    </div>
  );
};
