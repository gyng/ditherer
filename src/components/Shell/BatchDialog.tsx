import { plural, t } from "@src/i18n";
import { useEffect, useRef, useState } from "react";
import { Button, Dialog, Field, Icon, IconButton, ProgressBar, Select, Switch } from "@src/ui";
import { IMAGE_FORMATS } from "components/SaveAs/constants";
import { canvasToBlob, zipImages } from "components/SaveAs/export/exportArtifacts";
import { downloadBlob } from "components/SaveAs/helpers";
import { getAutoScale } from "context/autoScale";
import { useFilter } from "context/useFilter";
import { decodePicture } from "utils/decodeMedia";
import { SCALING_ALGORITHM } from "@gyng/ditherer-filters";
import { markFinished, useStayAwake } from "@src/pwa/attention";
import type { ShellApp } from "./types";
import s from "./BatchDialog.module.css";

type Item = {
  id: string;
  file: File;
  url: string;
  state: "waiting" | "working" | "done" | "failed";
};

const SIZES = [
  { value: "auto", label: "As when opened" },
  { value: "full", label: "Full size" },
  ...[2048, 1024, 512, 256].map((side) => ({
    value: String(side),
    label: `${side} px at most`,
  })),
];
const scaleFor = (size: string, width: number, height: number) => {
  if (size === "full") return 1;
  if (size === "auto") return getAutoScale(width, height);
  return Math.min(1, Number(size) / Math.max(width, height));
};
const isPicture = (file: File) => file.type.startsWith("image/");

const makeItem = (file: File): Item => ({
  id: crypto.randomUUID(),
  file,
  url: URL.createObjectURL(file),
  state: "waiting",
});

/** "photo.jpg" as "photo.png", and as "photo-2.png" if there is one already. */
const nameFor = (file: File, extension: string, taken: Set<string>) => {
  const base = file.name.replace(/\.[^.]+$/, "").replace(/[\\/]+/g, " ") || "picture";
  let name = `${base}.${extension}`;
  for (let copy = 2; taken.has(name.toLowerCase()); copy += 1)
    name = `${base}-${copy}.${extension}`;
  taken.add(name.toLowerCase());
  return name;
};

/** The filters on many pictures at once, saved together in a ZIP. */
export const BatchDialog = ({
  files,
  hold,
  onClose,
}: {
  /** What was dropped to open it. */
  files: File[];
  hold: ShellApp["exporting"]["hold"];
  onClose: () => void;
}) => {
  const { state, actions } = useFilter();
  const [items, setItems] = useState<Item[]>([]);
  const [format, setFormat] = useState("png");
  const [size, setSize] = useState("auto");
  const [withLayers, setWithLayers] = useState(true);
  const [running, setRunning] = useState(false);
  useStayAwake(running);
  const [message, setMessage] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const stopRef = useRef(false);
  const itemsRef = useRef(items);
  itemsRef.current = items;

  const add = (more: File[]) => {
    const pictures = more.filter(isPicture);
    setItems((now) => [...now, ...pictures.map(makeItem)]);
    const left = more.length - pictures.length;
    setMessage(
      left > 0 ? t("{left} left out, as only pictures can be exported together.", { left }) : null,
    );
  };
  const addRef = useRef(add);
  addRef.current = add;
  useEffect(() => {
    if (files.length > 0) addRef.current(files);
  }, [files]);
  useEffect(
    () => () => {
      stopRef.current = true;
      for (const { url } of itemsRef.current) URL.revokeObjectURL(url);
    },
    [],
  );
  const mark = (id: string, next: Item["state"]) =>
    setItems((now) => now.map((item) => (item.id === id ? { ...item, state: next } : item)));

  const renderOne = async (file: File) => {
    const picture = await decodePicture(file);
    const sessionId = `batch-${crypto.randomUUID()}`;
    try {
      const scale = scaleFor(size, picture.width, picture.height);
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(picture.width * scale));
      canvas.height = Math.max(1, Math.round(picture.height * scale));
      const context = canvas.getContext("2d");
      if (!context) throw new Error("No canvas");
      context.imageSmoothingEnabled = state.scalingAlgorithm === SCALING_ALGORITHM.AUTO;
      context.imageSmoothingQuality = "high";
      context.drawImage(picture, 0, 0, canvas.width, canvas.height);
      const result = await actions.renderFrameForExport(canvas, {
        sessionId,
        withLayers: withLayers && state.layers.length > 0,
        isOther: true,
      });
      if (!result) throw new Error("No result");
      // On a canvas of its own, as the result is used again for the next one.
      const out = document.createElement("canvas");
      out.width = result.width;
      out.height = result.height;
      const outContext = out.getContext("2d");
      if (outContext && format === "jpeg") {
        outContext.fillStyle = "#fff";
        outContext.fillRect(0, 0, out.width, out.height);
      }
      outContext?.drawImage(result, 0, 0);
      const blob = await canvasToBlob(out, `image/${format}`, 0.92);
      if (!blob) throw new Error("Not encoded");
      return blob;
    } finally {
      actions.clearExportSession(sessionId);
    }
  };

  const run = async () => {
    setRunning(true);
    setMessage(null);
    stopRef.current = false;
    setItems((now) => now.map((item) => ({ ...item, state: "waiting" })));
    const release = await hold();
    const taken = new Set<string>();
    const images: { name: string; blob: Blob }[] = [];
    let failed = 0;
    try {
      for (const { id, file } of itemsRef.current) {
        if (stopRef.current) break;
        mark(id, "working");
        // So that it is shown before the work starts.
        await new Promise((resolve) => setTimeout(resolve));
        try {
          const blob = await renderOne(file);
          images.push({ name: nameFor(file, format === "jpeg" ? "jpg" : format, taken), blob });
          mark(id, "done");
        } catch (error) {
          console.warn(`Could not export ${file.name}:`, error);
          failed += 1;
          mark(id, "failed");
        }
      }
      if (images.length === 1) downloadBlob(images[0].blob, images[0].name);
      else if (images.length > 1) downloadBlob(await zipImages(images), "ditherer-pictures.zip");
      const saved =
        images.length === 0
          ? t("Nothing was saved.")
          : images.length === 1
            ? t("Saved 1 picture.")
            : t("Saved {length} pictures in one ZIP.", { length: images.length });
      const why = failed > 0 ? t(" {failed} could not be opened or filtered.", { failed }) : "";
      setMessage(`${stopRef.current ? t("Stopped.") + " " : ""}${saved}${why}`);
    } catch (error) {
      console.error("Could not save the pictures:", error);
      setMessage(t("The ZIP could not be made. Try fewer pictures at once."));
    } finally {
      release();
      setRunning(false);
      markFinished();
      setItems((now) =>
        now.map((item) => (item.state === "working" ? { ...item, state: "waiting" } : item)),
      );
    }
  };

  const finished = items.filter(({ state: at }) => at === "done" || at === "failed").length;
  const filters = state.chain.filter(({ enabled, area }) => enabled && !area).length;
  return (
    <Dialog
      title={t("Export many pictures")}
      size="medium"
      onClose={onClose}
      dismissible={!running}
      footer={
        <>
          <Button disabled={running} onClick={() => inputRef.current?.click()}>
            {t("Add pictures")}
          </Button>
          {running ? (
            <Button variant="outline" onClick={() => (stopRef.current = true)}>
              {t("Stop")}
            </Button>
          ) : (
            <Button variant="solid" disabled={items.length === 0} onClick={() => void run()}>
              {t("Export")}
            </Button>
          )}
        </>
      }
    >
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        aria-label={t("Pictures to export")}
        onChange={(event) => {
          add([...(event.target.files ?? [])]);
          event.target.value = "";
        }}
      />
      <div
        className={s.pictures}
        data-over={over}
        onDragOver={(event) => {
          if (running) return;
          event.preventDefault();
          event.stopPropagation();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(event) => {
          event.preventDefault();
          event.stopPropagation();
          setOver(false);
          if (!running) add([...event.dataTransfer.files]);
        }}
      >
        {items.length === 0 ? (
          <button type="button" className={s.empty} onClick={() => inputRef.current?.click()}>
            {t("Choose pictures, or drop them here")}
          </button>
        ) : (
          <ul className={s.list}>
            {items.map(({ id, file, url, state: at }) => (
              <li key={id} className={s.item} data-state={at}>
                <img src={url} alt="" loading="lazy" decoding="async" />
                <span className={s.name}>{file.name}</span>
                {at === "done" ? <Icon name="check" /> : null}
                {at === "failed" ? <span className={s.failed}>{t("Failed")}</span> : null}
                <span className={s.spoken}>{at === "done" ? t("Done") : ""}</span>
                {running ? null : (
                  <span className={s.remove}>
                    <IconButton
                      icon="close"
                      label={t("Remove {name}", { name: file.name })}
                      tip=""
                      onClick={() => {
                        URL.revokeObjectURL(url);
                        setItems((now) => now.filter((one) => one.id !== id));
                      }}
                    />
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className={s.state} role="status">
        {running
          ? null
          : (message ??
            (filters === 0
              ? t("There are no filters yet, so the pictures would only change size and format.")
              : plural(
                  filters,
                  "All get the filter that is on now.",
                  "All get the {count} filters that are on now.",
                )))}
      </div>
      {running ? (
        <div className={s.state}>
          <ProgressBar
            label={t("Pictures exported")}
            value={finished / Math.max(1, items.length)}
          />
          <span className={s.count}>
            {t("{finished} of {length}", { finished, length: items.length })}
          </span>
        </div>
      ) : null}
      <Field label={t("Format")}>
        <Select
          label={t("Format")}
          value={format}
          options={IMAGE_FORMATS}
          disabled={running}
          onChange={setFormat}
        />
      </Field>
      <Field
        label={t("Size")}
        hint={t("Filters work on pixels, so their look depends on the size.")}
      >
        <Select
          label={t("Size")}
          value={size}
          options={SIZES}
          disabled={running}
          onChange={setSize}
        />
      </Field>
      {state.layers.some(({ kind }) => kind !== "area") ? (
        <Field label={t("With what is drawn")}>
          <Switch
            label={t("With what is drawn")}
            checked={withLayers}
            disabled={running}
            onChange={setWithLayers}
          />
        </Field>
      ) : null}
    </Dialog>
  );
};
