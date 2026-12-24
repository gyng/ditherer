import { useEffect, useState } from "react";
import { Button, Dialog, IconButton, Menu, MenuItem, MenuSeparator, TextField } from "@src/ui";
import { downloadBlob } from "components/SaveAs/helpers";
import { canKeep, listDrawings, type DrawingEntry } from "utils/drawings";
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

const Picture = ({ blob }: { blob: Blob | null }) => {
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
  const { offer } = drawings;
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
  entry: DrawingEntry;
  drawings: Drawings;
  onClose: () => void;
  onChanged: () => void;
  say: (message: string | null) => void;
}) => {
  const [renaming, setRenaming] = useState(false);
  const { id, saved, thumbnail } = entry;
  const name = nameOf(entry);
  const rename = (next: string) => {
    setRenaming(false);
    if (next.trim() && next.trim() !== entry.title)
      void drawings.renameProject(id, next.trim()).then(onChanged);
  };
  return (
    <li className={s.item}>
      <button
        type="button"
        className={s.open}
        aria-label={`Open ${name}, ${ageOf(saved)}`}
        onClick={() =>
          void drawings
            .open(id)
            .then((opened) => (opened ? onClose() : say("That one could not be opened.")))
        }
      >
        <Picture blob={thumbnail} />
        {renaming ? null : <span>{name}</span>}
        {renaming ? null : <small>{ageOf(saved)}</small>}
      </button>
      {renaming ? (
        <form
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
              if (event.key !== "Escape") return;
              // The window stays open.
              event.stopPropagation();
              event.nativeEvent.stopImmediatePropagation();
              setRenaming(false);
            }}
          />
        </form>
      ) : null}
      <span className={s.more}>
        <Menu
          label={`${name} actions`}
          trigger={<IconButton icon="more" label={`Actions for ${name}`} tip="" />}
        >
          <MenuItem onSelect={() => setRenaming(true)}>
            {entry.title === undefined ? "Keep as a project" : "Rename"}
          </MenuItem>
          <MenuItem
            onSelect={() =>
              void drawings.projectFile(id).then(
                ({ file, title }) => downloadBlob(file, fileNameOf(title)),
                () => say("That one could not be saved to a file."),
              )
            }
          >
            Save to a file
          </MenuItem>
          <MenuSeparator />
          <MenuItem onSelect={() => void drawings.forget(id).then(onChanged)}>
            Delete for good
          </MenuItem>
        </Menu>
      </span>
    </li>
  );
};

/** Projects, which have a name and stay, and drawings, which are kept by themselves for a while. */
export const ProjectsDialog = ({
  drawings,
  canSave,
  onOpenFile,
  onClose,
}: {
  drawings: Drawings;
  /** Whether anything is open. */
  canSave: boolean;
  onOpenFile: () => void;
  onClose: () => void;
}) => {
  const [list, setList] = useState<DrawingEntry[] | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [keeps, setKeeps] = useState(true);
  const refresh = () => void listDrawings().then(setList);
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
            ? "Projects stay in this browser. Save one to a file to move it, or to be safe."
            : `“${drawings.title}” is open, and saves as you work.`}
      </p>
      <p role="status" className={s.message}>
        {message}
      </p>
      {groups.map(({ label, entries = [] }) =>
        entries.length > 0 ? (
          <section key={label} aria-label={label}>
            <h3 className={s.group}>{label}</h3>
            <ul className={s.list}>
              {entries.map((entry) => (
                <Entry
                  key={entry.id}
                  entry={entry}
                  drawings={drawings}
                  onClose={onClose}
                  onChanged={refresh}
                  say={setMessage}
                />
              ))}
            </ul>
          </section>
        ) : null,
      )}
    </Dialog>
  );
};
