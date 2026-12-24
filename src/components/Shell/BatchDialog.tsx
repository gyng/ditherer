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
  ...[2048, 1024, 512, 256].map((side) => ({ value: String(side), label: `${side} px at most` })),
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
    setMessage(left > 0 ? `${left} left out, as only pictures can be exported together.` : null);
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
          ? "Nothing was saved."
          : images.length === 1
            ? "Saved 1 picture."
            : `Saved ${images.length} pictures in one ZIP.`;
      const why = failed > 0 ? ` ${failed} could not be opened or filtered.` : "";
      setMessage(`${stopRef.current ? "Stopped. " : ""}${saved}${why}`);
    } catch (error) {
      console.error("Could not save the pictures:", error);
      setMessage("The ZIP could not be made. Try fewer pictures at once.");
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
      title="Export many pictures"
      size="medium"
      onClose={onClose}
      dismissible={!running}
      footer={
        <>
          <Button disabled={running} onClick={() => inputRef.current?.click()}>
            Add pictures
          </Button>
          {running ? (
            <Button variant="outline" onClick={() => (stopRef.current = true)}>
              Stop
            </Button>
          ) : (
            <Button variant="solid" disabled={items.length === 0} onClick={() => void run()}>
              Export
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
        aria-label="Pictures to export"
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
            Choose pictures, or drop them here
          </button>
        ) : (
          <ul className={s.list}>
            {items.map(({ id, file, url, state: at }) => (
              <li key={id} className={s.item} data-state={at}>
                <img src={url} alt="" loading="lazy" decoding="async" />
                <span className={s.name}>{file.name}</span>
                {at === "done" ? <Icon name="check" /> : null}
                {at === "failed" ? <span className={s.failed}>Failed</span> : null}
                <span className={s.spoken}>{at === "done" ? "Done" : ""}</span>
                {running ? null : (
                  <span className={s.remove}>
                    <IconButton
                      icon="close"
                      label={`Remove ${file.name}`}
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
              ? "There are no filters yet, so the pictures would only change size and format."
              : `All get the ${filters === 1 ? "filter" : `${filters} filters`} that ${filters === 1 ? "is" : "are"} on now.`))}
      </div>
      {running ? (
        <div className={s.state}>
          <ProgressBar label="Pictures exported" value={finished / Math.max(1, items.length)} />
          <span className={s.count}>
            {finished} of {items.length}
          </span>
        </div>
      ) : null}
      <Field label="Format">
        <Select
          label="Format"
          value={format}
          options={IMAGE_FORMATS}
          disabled={running}
          onChange={setFormat}
        />
      </Field>
      <Field label="Size" hint="Filters work on pixels, so their look depends on the size.">
        <Select label="Size" value={size} options={SIZES} disabled={running} onChange={setSize} />
      </Field>
      {state.layers.some(({ kind }) => kind !== "area") ? (
        <Field label="With what is drawn">
          <Switch
            label="With what is drawn"
            checked={withLayers}
            disabled={running}
            onChange={setWithLayers}
          />
        </Field>
      ) : null}
    </Dialog>
  );
};
