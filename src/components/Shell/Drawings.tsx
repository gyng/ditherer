import { getLanguage, t } from "@src/i18n";
import { useEffect, useRef, useState } from "react";
import { Button, Dialog, IconButton, Menu, MenuItem, MenuSeparator, TextField } from "@src/ui";
import { downloadBlob } from "components/SaveAs/helpers";
import { canKeep, listProjects, type DrawingEntry, type Project } from "utils/drawings";
import { fileNameOf } from "utils/projectFile";
import type { ShellApp } from "./types";
import s from "./Drawings.module.css";

type Drawings = ShellApp["media"]["drawings"];

const ageOf = (saved: number) => {
  const ages = new Intl.RelativeTimeFormat(getLanguage(), { numeric: "auto" });
  const minutes = Math.round((saved - Date.now()) / 60e3);
  if (minutes > -60) return minutes > -1 ? t("just now") : ages.format(minutes, "minute");
  if (minutes > -1440) return ages.format(Math.round(minutes / 60), "hour");
  return ages.format(Math.round(minutes / 1440), "day");
};

export const Picture = ({ blob }: { blob: Blob | null }) => {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!blob) return;
    const made = URL.createObjectURL(blob);
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [blob]);
  return <span className={s.picture}>{url ? <img src={url} alt="" /> : null}</span>;
};

/** On a later visit, what was drawn last. It does not stand in the way of anything. */
export const DrawingOffer = ({ drawings }: { drawings: Drawings }) => {
  const { offer, olderFile } = drawings;
  const [hidden, setHidden] = useState(false);
  if (drawings.failed && !hidden)
    return (
      <aside className={s.offer} data-part="surface" role="status">
        <span className={s.failure}>
          {t(
            "This browser has no room to keep the drawing. Export the project so as not to lose it.",
          )}
        </span>
        <IconButton icon="close" label={t("Dismiss")} tip="" onClick={() => setHidden(true)} />
      </aside>
    );
  if (drawings.missingImages)
    return (
      <aside className={s.offer} data-part="surface" role="status">
        <span className={s.failure}>
          {t(
            "Some layer pictures or stamps could not be restored. You can still edit and save the rest.",
          )}
        </span>
        <IconButton
          icon="close"
          label={t("Dismiss")}
          tip=""
          onClick={drawings.dismissMissingImages}
        />
      </aside>
    );
  if (olderFile)
    return (
      <aside className={s.offer} data-part="surface" role="status">
        <span className={s.what}>
          <span>{t("Opened with your later changes")}</span>
          <small>{t("{name} does not have them", { name: olderFile.file.name })}</small>
        </span>
        <Button
          variant="outline"
          onClick={() =>
            void drawings
              .openProjectFile(olderFile.file, olderFile.handle, true)
              .catch((error: unknown) => console.warn("Could not open the project:", error))
          }
        >
          {t("Open as saved")}
        </Button>
        <IconButton icon="close" label={t("Dismiss")} tip="" onClick={drawings.dismissOlderFile} />
      </aside>
    );
  if (!offer) return null;
  return (
    <aside className={s.offer} data-part="surface" aria-label={t("Last drawing")}>
      <Picture blob={offer.thumbnail} />
      <span className={s.what}>
        <span>{offer.title ?? t("Your last drawing")}</span>
        <small>{ageOf(offer.saved)}</small>
      </span>
      <Button variant="outline" onClick={() => void drawings.open(offer.id)}>
        {t("Continue")}
      </Button>
      <IconButton icon="close" label={t("Not now")} tip="" onClick={drawings.dismissOffer} />
    </aside>
  );
};

/** What a person called it, or the file it is drawn on. */
const nameOf = ({ title, name }: DrawingEntry) => title ?? name;

const Entry = ({
  entry,
  drawings,
  onClose,
  onChanged,
  say,
}: {
  entry: Project;
  drawings: Drawings;
  onClose: () => void;
  /** With `deleted` it is gone, and says so. */
  onChanged: (deleted?: string) => void;
  say: (message: string | null) => void;
}) => {
  const [renaming, setRenaming] = useState(false);
  const [asking, setAsking] = useState(false);
  const { id, key, pictures, saved, thumbnail } = entry;
  const age =
    pictures > 1
      ? t("{pictures} pictures, {ageOf}", { pictures, ageOf: ageOf(saved) })
      : ageOf(saved);
  const name = nameOf(entry);
  const openRef = useRef<HTMLButtonElement>(null);
  const isOverRef = useRef(false);
  const stopRenaming = () => {
    isOverRef.current = true;
    setRenaming(false);
    openRef.current?.focus();
  };
  const rename = (next: string) => {
    // The field also loses the focus as it goes away.
    if (isOverRef.current) return;
    stopRenaming();
    if (next.trim() && next.trim() !== entry.title)
      void drawings.renameProject(key, next.trim()).then(() => onChanged());
  };
  return (
    <li className={s.item}>
      <button
        ref={openRef}
        type="button"
        className={s.open}
        aria-label={t("Open {name}, {age}", { name, age })}
        onClick={() =>
          void drawings
            .open(id)
            .then((opened) =>
              opened === false ? say(t("That one could not be opened.")) : onClose(),
            )
        }
      >
        <Picture blob={thumbnail} />
        {renaming ? null : <span>{name}</span>}
        {renaming ? null : <small>{age}</small>}
      </button>
      {renaming ? (
        <form
          data-own-escape
          onSubmit={(event) => {
            event.preventDefault();
            rename(String(new FormData(event.currentTarget).get("name")));
          }}
        >
          <TextField
            label={t("Name")}
            name="name"
            defaultValue={name}
            autoFocus
            onFocus={(event) => event.target.select()}
            onBlur={(event) => rename(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") stopRenaming();
            }}
          />
        </form>
      ) : null}
      <span className={s.more}>
        <Menu
          label={t("{name} actions", { name })}
          trigger={<IconButton icon="more" label={t("Actions for {name}", { name })} tip="" />}
        >
          <MenuItem
            onSelect={() => {
              isOverRef.current = false;
              setRenaming(true);
            }}
          >
            {entry.title === undefined ? t("Keep as a project") : t("Rename")}
          </MenuItem>
          <MenuItem
            onSelect={() =>
              void drawings.projectFile(key).then(
                ({ file, title }) => downloadBlob(file, fileNameOf(title)),
                () => say(t("That one could not be saved to a file.")),
              )
            }
          >
            {t("Save to a file")}
          </MenuItem>
          <MenuSeparator />
          <MenuItem danger onSelect={() => setAsking(true)}>
            {t("Delete")}
          </MenuItem>
        </Menu>
      </span>
      {asking ? (
        <div
          className={s.asking}
          role="group"
          aria-label={t("Delete {name}", { name })}
          data-own-escape
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            setAsking(false);
            openRef.current?.focus();
          }}
        >
          <span>{t("Delete “{name}” for good?", { name })}</span>
          <Button
            variant="outline"
            autoFocus
            onClick={() => {
              setAsking(false);
              openRef.current?.focus();
            }}
          >
            {t("Keep")}
          </Button>
          <Button
            className={s.delete}
            onClick={() =>
              void drawings.forget(key).then(
                () => onChanged(t("Deleted “{name}”.", { name })),
                () => say(t("That one could not be deleted.")),
              )
            }
          >
            {t("Delete")}
          </Button>
        </div>
      ) : null}
    </li>
  );
};

/** Projects, which have a name and stay, and drawings, which are kept by themselves for a while. */
export const ProjectsDialog = ({
  children,
  drawings,
  canSave,
  onOpenFile,
  onClose,
}: {
  children?: React.ReactNode;
  drawings: Drawings;
  /** Whether anything is open. */
  canSave: boolean;
  onOpenFile: () => void;
  onClose: () => void;
}) => {
  const [list, setList] = useState<Project[] | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [keeps, setKeeps] = useState(true);
  const listsRef = useRef<HTMLDivElement>(null);
  const refresh = () => void listProjects().then(setList);
  useEffect(() => {
    void canKeep().then(setKeeps);
    refresh();
  }, []);
  const save = async () => {
    setSaving(true);
    const kept = await drawings.saveProject(name.trim());
    setSaving(false);
    if (kept === "failed") {
      setMessage(t("There is no room to keep it here. Save it to a file."));
      return;
    }
    setName("");
    setMessage(
      kept === "frame"
        ? t("Saved “{name}” with this frame only, as the video cannot be kept here.", {
            name: name.trim(),
          })
        : t("Saved “{name}”.", { name: name.trim() }),
    );
    refresh();
  };
  const groups = [
    { label: t("Projects"), entries: list?.filter(({ title }) => title !== undefined) },
    { label: t("Recent drawings"), entries: list?.filter(({ title }) => title === undefined) },
  ];
  return (
    <Dialog
      title={t("Projects")}
      size="medium"
      onClose={onClose}
      footer={
        <Button variant="outline" onClick={onOpenFile}>
          {t("Open project file")}
        </Button>
      }
    >
      {keeps ? (
        <form
          className={s.save}
          onSubmit={(event) => {
            event.preventDefault();
            if (name.trim() && !saving) void save();
          }}
        >
          <TextField
            label={t("Name of the project")}
            placeholder={drawings.title === null ? t("Name this project") : t("Name of a copy")}
            value={name}
            disabled={!canSave}
            onChange={(event) => setName(event.target.value)}
          />
          <Button
            type="submit"
            variant="solid"
            disabled={!canSave || !name.trim()}
            waiting={saving}
          >
            {drawings.title === null ? t("Save") : t("Save copy")}
          </Button>
        </form>
      ) : null}
      <p className={s.note}>
        {!keeps
          ? t(
              "This browser does not let the app keep projects, as in some private windows. Save them to a file.",
            )
          : drawings.title === null
            ? t(
                "Name a project to keep pictures, filters, saved looks, palettes, brushes and Live sets together in this browser. Save it to a file to move it.",
              )
            : t("“{title}” is open, and saves as you work. What you open next is added to it.", {
                title: drawings.title,
              })}
      </p>
      <p role="status" className={s.message}>
        {message}
      </p>
      <div ref={listsRef} className={s.lists} tabIndex={-1}>
        {children}
        {groups.map(({ label, entries = [] }) =>
          entries.length > 0 ? (
            <section key={label} aria-label={label}>
              <h3 className={s.group}>{label}</h3>
              <ul className={s.list}>
                {entries.map((entry) => (
                  <Entry
                    key={entry.key}
                    entry={entry}
                    drawings={drawings}
                    onClose={onClose}
                    onChanged={(deleted) => {
                      refresh();
                      if (!deleted) return;
                      setMessage(deleted);
                      // What had the focus is gone.
                      listsRef.current?.focus();
                    }}
                    say={setMessage}
                  />
                ))}
              </ul>
            </section>
          ) : null,
        )}
      </div>
    </Dialog>
  );
};
