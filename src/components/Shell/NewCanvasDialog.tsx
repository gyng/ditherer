import { t } from "@src/i18n";
import { useState, type FormEvent } from "react";
import { Button, Dialog, Field, Select, Switch, TextField } from "@src/ui";
import s from "./NewCanvasDialog.module.css";

export type NewCanvas = {
  width: number;
  height: number;
  color: string | null;
  keepFilters: boolean;
};

const SIZES = [
  { label: "Square", width: 1080, height: 1080 },
  { label: "Wide", width: 1920, height: 1080 },
  { label: "Tall", width: 1080, height: 1920 },
  { label: "Tiny pixels", width: 32, height: 32 },
  { label: "Small pixels", width: 64, height: 64 },
  { label: "Large pixels", width: 128, height: 128 },
];
/** More than this is slow to filter, and some browsers refuse it. */
export const MOST = 4096;
const FORM = "new-canvas";

export const readSide = (text: string) => {
  const value = Number(text);
  return Number.isInteger(value) && value >= 1 && value <= MOST ? value : null;
};

/** Asks for the size and color of an empty picture. */
export const NewCanvasDialog = ({
  color,
  picture,
  onCreate,
  onClose,
}: {
  /** The one in hand. */
  color: string;
  /** The open one, whose size can be taken. */
  picture: { width: number; height: number } | null;
  onCreate: (canvas: NewCanvas) => void;
  onClose: () => void;
}) => {
  const [width, setWidth] = useState("1080");
  const [height, setHeight] = useState("1080");
  const [background, setBackground] = useState("white");
  const [keepFilters, setKeepFilters] = useState(false);
  const wide = readSide(width);
  const tall = readSide(height);
  const sizes = picture
    ? [...SIZES, { label: t("As it is now"), width: picture.width, height: picture.height }]
    : SIZES;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!wide || !tall) return;
    const colors: Record<string, string | null> = { white: "#ffffff", black: "#000000", color };
    onCreate({ width: wide, height: tall, color: colors[background] ?? null, keepFilters });
  };
  return (
    <Dialog
      title={t("New canvas")}
      size="small"
      onClose={onClose}
      footer={
        <Button variant="solid" type="submit" form={FORM} disabled={!wide || !tall}>
          {t("Create")}
        </Button>
      }
    >
      <form id={FORM} onSubmit={submit}>
        <div className={s.sizes} role="group" aria-label={t("Size")}>
          {sizes.map((size) => {
            const shape = Math.max(size.width, size.height);
            return (
              <button
                key={size.label}
                type="button"
                className={s.size}
                aria-pressed={size.width === wide && size.height === tall}
                onClick={() => {
                  setWidth(String(size.width));
                  setHeight(String(size.height));
                }}
              >
                <i
                  style={{
                    width: `${(size.width / shape) * 28}px`,
                    height: `${(size.height / shape) * 28}px`,
                  }}
                  aria-hidden="true"
                />
                <span>{t(size.label)}</span>
                <small>{`${size.width} × ${size.height}`}</small>
              </button>
            );
          })}
        </div>
        <div className={s.sides}>
          <TextField
            label={t("Width")}
            inputMode="numeric"
            value={width}
            onChange={(event) => setWidth(event.target.value)}
            aria-invalid={!wide}
          />
          <span aria-hidden="true">×</span>
          <TextField
            label={t("Height")}
            inputMode="numeric"
            value={height}
            onChange={(event) => setHeight(event.target.value)}
            aria-invalid={!tall}
          />
        </div>
        {wide && tall ? null : (
          <p className={s.error} role="alert">
            {t("Use whole numbers from 1 to {MOST}.", { MOST })}
          </p>
        )}
        <Field label={t("Background")}>
          <Select
            label={t("Background")}
            value={background}
            onChange={setBackground}
            options={[
              { value: "white", label: t("White") },
              { value: "black", label: t("Black") },
              { value: "color", label: t("The brush color") },
              { value: "clear", label: t("Transparent") },
            ]}
          />
        </Field>
        <Field label={t("Keep the filters")}>
          <Switch label={t("Keep the filters")} checked={keepFilters} onChange={setKeepFilters} />
        </Field>
        {picture ? (
          <p className={s.note}>{t("This replaces the open picture and its layers.")}</p>
        ) : null}
      </form>
    </Dialog>
  );
};
