import { plural, t } from "@src/i18n";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Button, Dialog, Field, RadioGroup, Select, Switch } from "@src/ui";
import { RangeControl } from "@src/ui/controls/RangeControl";
import { canvasToBlob, zipImages } from "components/SaveAs/export/exportArtifacts";
import { downloadBlob } from "components/SaveAs/helpers";
import {
  dotted,
  enlarge,
  hexOf,
  inksOf,
  printed,
  processPlates,
  spotPlates,
  type Plate,
} from "utils/separations";
import s from "./SeparationsDialog.module.css";

const MOST_INKS = 8;
/** What a browser can still make a canvas of. */
const MOST_PIXELS = 60_000_000;
const DOTS = [
  { value: "0", label: "None, shades of gray" },
  { value: "6", label: "Fine dots" },
  { value: "10", label: "Medium dots" },
  { value: "16", label: "Coarse dots" },
];
const MARGIN = 72;

const isPaper = ({ color }: Plate) => color.every((part) => part >= 235);

/** Black where the ink goes, as printers ask for it. */
const drawPlate = (
  ink: Uint8ClampedArray,
  width: number,
  height: number,
  { label, marks }: { label: string; marks: boolean },
) => {
  const image = new ImageData(width, height);
  for (let index = 0; index < ink.length; index += 1) {
    const at = index * 4;
    image.data[at] = image.data[at + 1] = image.data[at + 2] = 255 - ink[index];
    image.data[at + 3] = 255;
  }
  const margin = marks ? MARGIN : 0;
  const canvas = document.createElement("canvas");
  canvas.width = width + margin * 2;
  canvas.height = height + margin * 2;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("No canvas");
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.putImageData(image, margin, margin);
  if (!marks) return canvas;
  // At the same places on every plate, to lay them exactly on top of each other.
  context.strokeStyle = context.fillStyle = "#000";
  context.lineWidth = 2;
  const middle = margin / 2;
  for (const x of [middle, canvas.width - middle])
    for (const y of [middle, canvas.height - middle]) {
      context.beginPath();
      context.arc(x, y, 12, 0, Math.PI * 2);
      context.moveTo(x - 22, y);
      context.lineTo(x + 22, y);
      context.moveTo(x, y - 22);
      context.lineTo(x, y + 22);
      context.stroke();
    }
  context.font = "20px sans-serif";
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText(label, canvas.width / 2, canvas.height - middle, width);
  return canvas;
};

/** The result as one plate for each ink, for a risograph or a screen printer. */
export const SeparationsDialog = ({
  image,
  name,
  onClose,
}: {
  /** The result at full quality. */
  image: () => Promise<Blob>;
  name: string | null;
  onClose: () => void;
}) => {
  const [picture, setPicture] = useState<ImageData | null>(null);
  const [kind, setKind] = useState("spot");
  const [count, setCount] = useState(0);
  /** By color, those that someone has turned on or off. */
  const [printsInk, setPrintsInk] = useState<Record<string, boolean>>({});
  const [shown, setShown] = useState("all");
  const [dots, setDots] = useState("0");
  const [times, setTimes] = useState("1");
  const [marks, setMarks] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const previewRef = useRef<HTMLCanvasElement>(null);
  const imageRef = useRef(image);

  useEffect(() => {
    let isOpen = true;
    // As it was when the window opened, also while a video plays on.
    void (async () => {
      const bitmap = await createImageBitmap(await imageRef.current());
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      context?.drawImage(bitmap, 0, 0);
      bitmap.close();
      const data = context?.getImageData(0, 0, canvas.width, canvas.height);
      if (!isOpen || !data) return;
      setPicture(data);
      // As many as there are, or a number that people do print.
      const found = inksOf(data, MOST_INKS + 1).length;
      setCount(found > MOST_INKS ? 4 : found);
    })().catch((error: unknown) => {
      console.warn("Could not read the result:", error);
      if (isOpen) setMessage(t("The result could not be read."));
    });
    return () => {
      isOpen = false;
    };
  }, []);

  const { width = 1, height = 1 } = picture ?? {};
  const plates = useMemo(() => {
    if (!picture || count === 0) return [];
    return kind === "process"
      ? processPlates(picture)
      : spotPlates(picture, inksOf(picture, count));
  }, [picture, kind, count]);
  const isPrinted = (plate: Plate) => printsInk[plate.name] ?? !isPaper(plate);
  const chosen = plates.filter(isPrinted);
  const cell = Number(dots);
  const isShown = plates.find((plate) => plate.name === shown);

  useEffect(() => {
    const canvas = previewRef.current;
    if (!canvas || !picture) return;
    canvas.width = width;
    canvas.height = height;
    const on = plates.filter((plate) => printsInk[plate.name] ?? !isPaper(plate));
    const seen = isShown ? [isShown] : on;
    const laid =
      kind === "process" && cell > 0
        ? seen.map((plate) => ({
            ...plate,
            // Smaller dots than this would all be gray.
            ink: dotted(plate, width, height, Math.max(3, cell / Number(times))),
          }))
        : seen;
    canvas.getContext("2d")?.putImageData(printed(laid, width, height), 0, 0);
  }, [picture, plates, printsInk, isShown, kind, cell, times, width, height]);

  const sizes = [1, 2, 4, 8].map((value) => ({
    value: String(value),
    label: `${width * value} × ${height * value}`,
    disabled: width * height * value * value > MOST_PIXELS,
  }));

  const save = async () => {
    setSaving(true);
    setMessage(null);
    try {
      const by = Number(times);
      const images: { name: string; blob: Blob }[] = [];
      for (const [index, plate] of chosen.entries()) {
        // One after the other, so that the page is not held up for all of them.
        await new Promise((resolve) => setTimeout(resolve));
        let ink = enlarge(plate.ink, width, height, by);
        if (kind === "process" && cell > 0)
          ink = dotted({ ...plate, ink }, width * by, height * by, cell);
        const canvas = drawPlate(ink, width * by, height * by, {
          label: t("{value} of {length}: {name}", {
            value: index + 1,
            length: chosen.length,
            name: plate.name,
          }),
          marks,
        });
        const blob = await canvasToBlob(canvas, "image/png");
        if (!blob) throw new Error("Too large");
        const file = kind === "process" ? plate.name.toLowerCase() : hexOf(plate.color);
        images.push({ name: `${index + 1}-${file}.png`, blob });
      }
      const base = name?.replace(/\.[^.]+$/, "").replace(/[\\/:]+/g, " ") || "picture";
      downloadBlob(await zipImages(images), `${base}-plates.zip`);
      setMessage(
        plural(images.length, "Saved {count} plate in a ZIP.", "Saved {count} plates in a ZIP."),
      );
    } catch (error) {
      console.error("Could not save the plates:", error);
      setMessage(t("The plates could not be made. Try a smaller size."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      title={t("Print separations")}
      size="medium"
      onClose={onClose}
      footer={
        <>
          <span role="status" className={s.message}>
            {message}
          </span>
          <Button
            variant="solid"
            disabled={chosen.length === 0}
            waiting={saving}
            onClick={() => void save()}
          >
            {t("Save plates")}
          </Button>
        </>
      }
    >
      <div className={s.screen}>
        <canvas
          ref={previewRef}
          className={s.preview}
          role="img"
          aria-label={
            isShown ? t("Plate of {name}", { name: isShown.name }) : t("All inks together")
          }
        />
      </div>
      <div className={s.plates} role="group" aria-label={t("Plates")}>
        <button
          type="button"
          className={s.plate}
          aria-pressed={!isShown}
          onClick={() => setShown("all")}
        >
          <span className={s.all} aria-hidden="true" />
          {t("All")}
        </button>
        {plates.map((plate) => (
          <button
            key={plate.name}
            type="button"
            className={s.plate}
            data-off={!isPrinted(plate)}
            aria-pressed={plate === isShown}
            onClick={() => setShown(plate.name)}
          >
            <span
              className={s.ink}
              style={{ "--ink": `#${hexOf(plate.color)}` } as CSSProperties}
              aria-hidden="true"
            />
            {t(plate.name)}
          </button>
        ))}
      </div>
      {isShown ? (
        <Field
          label={t("Print {name}", { name: isShown.name })}
          hint={t(
            "Leave out the color of the paper. The lightest is left out by itself when it is close to white.",
          )}
        >
          <Switch
            label={t("Print {name}", { name: isShown.name })}
            checked={isPrinted(isShown)}
            onChange={(on) => setPrintsInk({ ...printsInk, [isShown.name]: on })}
          />
        </Field>
      ) : null}
      <Field
        label={t("Inks")}
        hint={t(
          "Its own colors: one plate for each color, as for a risograph or screen printing.\nCMYK: the four inks of most printers, mixed on the paper.",
        )}
      >
        <RadioGroup
          label={t("Inks")}
          value={kind}
          options={[
            { value: "spot", label: t("Its own colors") },
            { value: "process", label: "CMYK" },
          ]}
          onChange={(next) => {
            setKind(next);
            setShown("all");
          }}
        />
      </Field>
      {kind === "spot" ? (
        <Field label={t("Number of colors")}>
          <RangeControl
            label={t("Number of colors")}
            value={Math.max(1, count)}
            min={1}
            max={MOST_INKS}
            step={1}
            onChange={(next) => {
              setCount(Math.round(next));
              setShown("all");
            }}
          />
        </Field>
      ) : (
        <Field
          label={t("Dots")}
          hint={t("Most presses cannot print gray, only dots of different sizes.")}
        >
          <Select label={t("Dots")} value={dots} options={DOTS} onChange={setDots} />
        </Field>
      )}
      <Field label={t("Size")}>
        <Select label={t("Size")} value={times} options={sizes} onChange={setTimes} />
      </Field>
      <Field
        label={t("Registration marks")}
        hint={t("Crosses around each plate, to line them up, and its name below.")}
      >
        <Switch label={t("Registration marks")} checked={marks} onChange={setMarks} />
      </Field>
    </Dialog>
  );
};
