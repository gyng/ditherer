import { useEffect, useState } from "react";
import { Button, Dialog, IconButton } from "@src/ui";
import { canKeep, deleteDrawing, listDrawings, type DrawingEntry } from "utils/drawings";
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
        <span>Your last drawing</span>
        <small>{ageOf(offer.saved)}</small>
      </span>
      <Button variant="outline" onClick={() => void drawings.open(offer.id)}>
        Continue
      </Button>
      <IconButton icon="close" label="Not now" tip="" onClick={drawings.dismissOffer} />
    </aside>
  );
};

export const DrawingsDialog = ({
  drawings,
  onClose,
}: {
  drawings: Drawings;
  onClose: () => void;
}) => {
  const [list, setList] = useState<DrawingEntry[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [keeps, setKeeps] = useState(true);
  useEffect(() => {
    let isOpen = true;
    void canKeep().then((can) => {
      if (isOpen) setKeeps(can);
    });
    void listDrawings().then((found) => {
      if (isOpen) setList(found);
    });
    return () => {
      isOpen = false;
    };
  }, []);
  return (
    <Dialog title="Recent drawings" size="medium" onClose={onClose}>
      <p className={s.note}>
        {keeps
          ? "Drawings are kept in this browser as you work, up to twelve. To keep one for good, export its project."
          : "This browser does not let the app keep drawings, as in some private windows. Export the project to keep one."}
      </p>
      {failed ? <p role="alert">That drawing could not be opened.</p> : null}
      {keeps && list?.length === 0 ? (
        <p>There are none yet. Paint on a picture, and it shows up here.</p>
      ) : null}
      <ul className={s.list}>
        {list?.map(({ id, name, saved, thumbnail }) => (
          <li key={id} className={s.item}>
            <button
              type="button"
              className={s.open}
              onClick={() =>
                void drawings.open(id).then((opened) => (opened ? onClose() : setFailed(true)))
              }
            >
              <Picture blob={thumbnail} />
              <span>{name}</span>
              <small>{ageOf(saved)}</small>
            </button>
            <IconButton
              icon="trash"
              label={`Delete ${name}, ${ageOf(saved)}`}
              tip=""
              onClick={() =>
                void deleteDrawing(id).then(() =>
                  setList((now) => now?.filter((one) => one.id !== id) ?? null),
                )
              }
            />
          </li>
        ))}
      </ul>
    </Dialog>
  );
};
