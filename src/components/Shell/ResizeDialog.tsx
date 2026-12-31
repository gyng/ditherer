import { t } from "@src/i18n";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button, Dialog, Field, RadioGroup, Select, Switch, TextField } from "@src/ui";
import { hasMotion, springEasing } from "@src/ui/spring";
import { scaled } from "utils/scaled";
import { cutPicture, reframe, rescale, type Frame } from "utils/reframe";
import type { Layer } from "utils/layers";
import { MOST, readSide } from "./NewCanvasDialog";
import s from "./ResizeDialog.module.css";

type Picture = CanvasImageSource & { width: number; height: number };
type Mode = "crop" | "scale";
const FORM = "resize";
const PLACES = ["top left", "top", "top right", "left", "middle", "right"].concat([
  "bottom left",
  "bottom",
  "bottom right",
]);
const POP = springEasing({ stiffness: 420, damping: 22 });

/** Where the new picture lies on the old one, if this side or corner stays. */
const frameOf = (picture: Picture, width: number, height: number, place: number): Frame => ({
  left: Math.round(((picture.width - width) * (place % 3)) / 2),
  top: Math.round(((picture.height - height) * Math.floor(place / 3)) / 2),
  width,
  height,
});

/** The old picture and the new edges around it. */
const Preview = ({
  picture,
  frame,
  place,
  onPlace,
}: {
  picture: Picture;
  frame: Frame;
  place: number;
  onPlace: (place: number) => void;
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const edgesRef = useRef<HTMLDivElement>(null);
  const left = Math.min(0, frame.left);
  const top = Math.min(0, frame.top);
  const wide = Math.max(picture.width, frame.left + frame.width) - left;
  const high = Math.max(picture.height, frame.top + frame.height) - top;
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const by = Math.min(1, 400 / Math.max(picture.width, picture.height));
    canvas.width = Math.max(1, picture.width * by);
    canvas.height = Math.max(1, picture.height * by);
    canvas.getContext("2d")?.drawImage(picture, 0, 0, canvas.width, canvas.height);
  }, [picture]);
  const share = (value: number, of: number) => `${(value / of) * 100}%`;
  const style = {
    left: share(frame.left - left, wide),
    top: share(frame.top - top, high),
    width: share(frame.width, wide),
    height: share(frame.height, high),
  };
  const shownRef = useRef(style);
  useEffect(() => {
    const edges = edgesRef.current;
    const from = shownRef.current;
    shownRef.current = style;
    if (edges && hasMotion(edges)) edges.animate?.([from, style], POP);
  }, [style.left, style.top, style.width, style.height]);
  return (
    <div className={s.stage}>
      <div
        className={s.preview}
        style={{ aspectRatio: `${wide} / ${high}`, "--shape": wide / high } as object}
      >
        <canvas
          ref={canvasRef}
          aria-hidden="true"
          style={{
            left: share(-left, wide),
            top: share(-top, high),
            width: share(picture.width, wide),
            height: share(picture.height, high),
          }}
        />
        <div ref={edgesRef} className={s.edges} style={style}>
          <div className={s.places} role="group" aria-label={t("What stays in place")}>
            {PLACES.map((name, index) => (
              <button
                key={name}
                type="button"
                aria-label={name}
                aria-pressed={index === place}
                onClick={() => onPlace(index)}
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};

/** Cuts or extends the picture, or scales it. The layers go along. */
export const ResizeDialog = ({
  picture,
  layers,
  color,
  onReplace,
  onClose,
}: {
  picture: Picture;
  layers: Layer[];
  /** The one in hand. */
  color: string;
  onReplace: (picture: HTMLCanvasElement, layers: Layer[]) => void;
  onClose: () => void;
}) => {
  const [mode, setMode] = useState<Mode>("crop");
  const [width, setWidth] = useState(String(picture.width));
  const [height, setHeight] = useState(String(picture.height));
  const [edges, setEdges] = useState(false);
  const [keeps, setKeeps] = useState(true);
  const [place, setPlace] = useState(4);
  const [background, setBackground] = useState("clear");
  const wide = readSide(width);
  const tall = readSide(height);
  const follows = mode === "scale" && keeps;
  const changeWidth = (text: string) => {
    setWidth(text);
    const next = readSide(text);
    if (follows && next)
      setHeight(String(Math.max(1, Math.round((next * picture.height) / picture.width))));
  };
  const changeHeight = (text: string) => {
    setHeight(text);
    const next = readSide(text);
    if (follows && next)
      setWidth(String(Math.max(1, Math.round((next * picture.width) / picture.height))));
  };
  const isSame = wide === picture.width && tall === picture.height;
  const grows = Boolean(wide && tall && (wide > picture.width || tall > picture.height));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!wide || !tall || isSame) return;
    if (mode === "scale") {
      const to = { width: wide, height: tall };
      onReplace(scaled(picture, wide, tall, edges), rescale(layers, picture, to));
      return;
    }
    const frame = frameOf(picture, wide, tall, place);
    const colors: Record<string, string | null> = { white: "#ffffff", black: "#000000", color };
    onReplace(
      cutPicture(picture, frame, colors[background] ?? null),
      reframe(layers, picture, frame),
    );
  };
  return (
    <Dialog
      title={t("Crop or resize")}
      size="small"
      onClose={onClose}
      footer={
        <Button variant="solid" type="submit" form={FORM} disabled={!wide || !tall || isSame}>
          {mode === "scale" ? t("Scale##to change the size") : grows ? t("Resize") : t("Crop")}
        </Button>
      }
    >
      <form id={FORM} onSubmit={submit}>
        <RadioGroup
          label={t("How")}
          value={mode}
          options={[
            { value: "crop", label: t("Crop or extend") },
            { value: "scale", label: t("Scale everything") },
          ]}
          onChange={setMode}
        />
        {mode === "crop" ? (
          <Preview
            picture={picture}
            frame={frameOf(picture, wide ?? picture.width, tall ?? picture.height, place)}
            place={place}
            onPlace={setPlace}
          />
        ) : null}
        <div className={s.sides}>
          <TextField
            label={t("Width")}
            inputMode="numeric"
            value={width}
            onChange={(event) => changeWidth(event.target.value)}
            aria-invalid={!wide}
          />
          <span aria-hidden="true">×</span>
          <TextField
            label={t("Height")}
            inputMode="numeric"
            value={height}
            onChange={(event) => changeHeight(event.target.value)}
            aria-invalid={!tall}
          />
        </div>
        {wide && tall ? null : (
          <p className={s.error} role="alert">
            {t("Use whole numbers from 1 to {MOST}.", { MOST })}
          </p>
        )}
        {mode === "scale" ? (
          <>
            <Field label={t("Keep the proportions")}>
              <Switch label={t("Keep the proportions")} checked={keeps} onChange={setKeeps} />
            </Field>
            {wide !== null &&
              tall !== null &&
              wide <= picture.width &&
              tall <= picture.height &&
              (wide < picture.width || tall < picture.height) && (
                <Field
                  label={t("Preserve thin lines")}
                  hint={t(
                    "Boost small contrasting details while reducing pixel art or line drawings.",
                  )}
                >
                  <Switch label={t("Preserve thin lines")} checked={edges} onChange={setEdges} />
                </Field>
              )}
          </>
        ) : grows ? (
          <Field label={t("New parts")}>
            <Select
              label={t("New parts")}
              value={background}
              onChange={setBackground}
              options={[
                { value: "clear", label: t("Transparent") },
                { value: "white", label: t("White") },
                { value: "black", label: t("Black") },
                { value: "color", label: t("The brush color") },
              ]}
            />
          </Field>
        ) : null}
      </form>
    </Dialog>
  );
};
