import { useEffect, useRef, useState } from "react";
import { Button, Dialog, IconButton, Menu, MenuItem, MenuSeparator, TextField } from "@src/ui";
import { downloadBlob } from "components/SaveAs/helpers";
import { canKeep, listProjects, type DrawingEntry, type Project } from "utils/drawings";
import { fileNameOf } from "utils/projectFile";
import type { ShellApp } from "./types";
import s from "./Drawings.module.css";

type Drawings = ShellApp["media"]["drawings"];

const ages = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
const ageOf = (saved: number) => {
  const minutes = Math.round((saved - Date.now()) / 60e3);
  if (minutes > -60) return minutes > -1 ? "just now" : ages.format(minutes, "minute");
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
          This browser has no room to keep the drawing. Export the project so as not to lose it.
        </span>
        <IconButton icon="close" label="Dismiss" tip="" onClick={() => setHidden(true)} />
      </aside>
    );
  if (drawings.missingImages)
    return (
      <aside className={s.offer} data-part="surface" role="status">
        <span className={s.failure}>
          Some layer pictures or stamps could not be restored. You can still edit and save the rest.
        </span>
        <IconButton icon="close" label="Dismiss" tip="" onClick={drawings.dismissMissingImages} />
      </aside>
    );
  if (olderFile)
    return (
      <aside className={s.offer} data-part="surface" role="status">
        <span className={s.what}>
          <span>Opened with your later changes</span>
          <small>{olderFile.file.name} does not have them</small>
        </span>
        <Button
          variant="outline"
          onClick={() =>
            void drawings
              .openProjectFile(olderFile.file, olderFile.handle, true)
              .catch((error: unknown) => console.warn("Could not open the project:", error))
          }
        >
          Open as saved
        </Button>
        <IconButton icon="close" label="Dismiss" tip="" onClick={drawings.dismissOlderFile} />
      </aside>
    );
  if (!offer) return null;
  return (
    <aside className={s.offer} data-part="surface" aria-label="Last drawing">
      <Picture blob={offer.thumbnail} />
      <span className={s.what}>
        <span>{offer.title ?? "Your last drawing"}</span>
        <small>{ageOf(offer.saved)}</small>
      </span>
      <Button variant="outline" onClick={() => void drawings.open(offer.id)}>
        Continue
      </Button>
      <IconButton icon="close" label="Not now" tip="" onClick={drawings.dismissOffer} />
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
  const age = pictures > 1 ? `${pictures} pictures, ${ageOf(saved)}` : ageOf(saved);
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
        aria-label={`Open ${name}, ${age}`}
        onClick={() =>
          void drawings
            .open(id)
            .then((opened) => (opened === false ? say("That one could not be opened.") : onClose()))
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
            label="Name"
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
          label={`${name} actions`}
          trigger={<IconButton icon="more" label={`Actions for ${name}`} tip="" />}
        >
          <MenuItem
            onSelect={() => {
              isOverRef.current = false;
              setRenaming(true);
            }}
          >
            {entry.title === undefined ? "Keep as a project" : "Rename"}
          </MenuItem>
          <MenuItem
            onSelect={() =>
              void drawings.projectFile(key).then(
                ({ file, title }) => downloadBlob(file, fileNameOf(title)),
                () => say("That one could not be saved to a file."),
              )
            }
          >
            Save to a file
          </MenuItem>
          <MenuSeparator />
          <MenuItem danger onSelect={() => setAsking(true)}>
            Delete
          </MenuItem>
        </Menu>
      </span>
      {asking ? (
        <div
          className={s.asking}
          role="group"
          aria-label={`Delete ${name}`}
          data-own-escape
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            setAsking(false);
            openRef.current?.focus();
          }}
        >
          <span>Delete “{name}” for good?</span>
          <Button
            variant="outline"
            autoFocus
            onClick={() => {
              setAsking(false);
              openRef.current?.focus();
            }}
          >
            Keep
          </Button>
          <Button
            className={s.delete}
            onClick={() =>
              void drawings.forget(key).then(
                () => onChanged(`Deleted “${name}”.`),
                () => say("That one could not be deleted."),
              )
            }
          >
            Delete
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
      setMessage("There is no room to keep it here. Save it to a file.");
      return;
    }
    setName("");
    setMessage(
      kept === "frame"
        ? `Saved “${name.trim()}” with this frame only, as the video cannot be kept here.`
        : `Saved “${name.trim()}”.`,
    );
    refresh();
  };
  const groups = [
    { label: "Projects", entries: list?.filter(({ title }) => title !== undefined) },
    { label: "Recent drawings", entries: list?.filter(({ title }) => title === undefined) },
  ];
  return (
    <Dialog
      title="Projects"
      size="medium"
      onClose={onClose}
      footer={
        <Button variant="outline" onClick={onOpenFile}>
          Open project file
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
            label="Name of the project"
            placeholder={drawings.title === null ? "Name this project" : "Name of a copy"}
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
            {drawings.title === null ? "Save" : "Save copy"}
          </Button>
        </form>
      ) : null}
      <p className={s.note}>
        {!keeps
          ? "This browser does not let the app keep projects, as in some private windows. Save them to a file."
          : drawings.title === null
            ? "Name a project to keep pictures, filters, saved looks, palettes, brushes and Live sets together in this browser. Save it to a file to move it."
            : `“${drawings.title}” is open, and saves as you work. What you open next is added to it.`}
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
