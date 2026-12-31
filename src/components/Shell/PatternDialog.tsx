import { useEffect, useMemo, useRef, useState } from "react";
import { getThemeName, THEMES } from "@gyng/ditherer-filters";
import { Button, Dialog, Field, Select, Disclosure } from "@src/ui";
import { RangeControl } from "@src/ui/controls/RangeControl";
import { palettePng, proofPixels } from "utils/proof";
import { chart, inspectColors, printChart } from "utils/pattern";
import { downloadBlob } from "components/SaveAs/helpers";
import s from "./Creative.module.css";

export default function PatternDialog({
  image,
  onClose,
  pattern,
}: {
  image: () => Promise<Blob>;
  onClose: () => void;
  pattern: boolean;
}) {
  const read = useRef(image);
  const [source, setSource] = useState<HTMLCanvasElement>();
  const [error, fail] = useState(false);
  const [target, choose] = useState("");
  const [paper, setPaper] = useState("screen");
  const proof = useRef<HTMLCanvasElement>(null);
  const [unit, setUnit] = useState<"Stitches" | "Beads" | "Tiles">("Stitches");
  const [size, resize] = useState(80);
  const [colors, limit] = useState(12);
  const preview = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let stopped = false;
    void read
      .current()
      .then((blob) => createImageBitmap(blob))
      .then((bitmap) => {
        try {
          if (stopped) return;
          const canvas = document.createElement("canvas");
          canvas.width = bitmap.width;
          canvas.height = bitmap.height;
          canvas.getContext("2d", { willReadFrequently: true })!.drawImage(bitmap, 0, 0);
          setSource(canvas);
          resize(Math.min(80, Math.max(canvas.width, canvas.height)));
        } finally {
          bitmap.close();
        }
      })
      .catch(() => {
        if (!stopped) fail(true);
      });
    return () => {
      stopped = true;
    };
  }, []);
  const data = useMemo(() => {
    if (!source) return;
    const scale = pattern ? size / Math.max(source.width, source.height) : 1;
    const canvas = scale === 1 ? source : document.createElement("canvas");
    if (canvas !== source) {
      canvas.width = Math.max(1, Math.round(source.width * scale));
      canvas.height = Math.max(1, Math.round(source.height * scale));
      const ctx = canvas.getContext("2d")!;
      ctx.imageSmoothingEnabled = scale < 1;
      ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    }
    return canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
  }, [source, size, pattern]);
  useEffect(() => {
    const canvas = proof.current;
    if (!canvas || !source) return;
    const ratio = Math.min(1, 480 / Math.max(source.width, source.height));
    canvas.width = Math.max(1, Math.round(source.width * ratio));
    canvas.height = Math.max(1, Math.round(source.height * ratio));
    const ctx = canvas.getContext("2d")!;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
    proofPixels(image.data, target ? THEMES[target] : undefined, Number(paper) || 0);
    ctx.putImageData(image, 0, 0);
  }, [source, paper, target]);
  const grid = useMemo(
    () => (data && pattern ? chart(data, colors) : null),
    [data, colors, pattern],
  );
  const counts = useMemo(
    () => (data && !pattern ? inspectColors(data, THEMES[target]) : null),
    [data, target, pattern],
  );
  useEffect(() => {
    const canvas = preview.current;
    if (!canvas || !grid) return;
    canvas.width = grid.width;
    canvas.height = grid.height;
    const ctx = canvas.getContext("2d")!,
      inks = new Map(grid.key.map((k) => [k.symbol, k.hex]));
    grid.cells.forEach((c, i) => {
      if (c) {
        ctx.fillStyle = inks.get(c)!;
        ctx.fillRect(i % grid.width, Math.floor(i / grid.width), 1, 1);
      }
    });
  }, [grid]);
  return (
    <Dialog
      title={pattern ? "Counted pattern" : "Palette inspector"}
      onClose={onClose}
      footer={
        grid && (
          <Button
            variant="solid"
            disabled={!grid.key.length}
            onClick={() =>
              downloadBlob(
                new Blob([printChart(grid, unit)], { type: "text/html" }),
                "pattern.html",
              )
            }
          >
            Download printable chart
          </Button>
        )
      }
    >
      {!source ? (
        <p role="status">{error ? "Could not read the result." : "Reading result…"}</p>
      ) : null}
      {grid && (
        <>
          <div className={s.screen}>
            <canvas ref={preview} aria-label="Pattern preview" />
          </div>
          <p>
            {grid.width} × {grid.height} · {grid.key.reduce((sum, k) => sum + k.count, 0)}{" "}
            {unit.toLowerCase()} · {grid.key.length} colors
          </p>
          <Disclosure label="Color key">
            {grid.key.map((k) => (
              <div className={s.ink} key={k.symbol}>
                <i style={{ background: k.hex }} />
                <b>{k.symbol}</b>
                {k.hex}
                <span>
                  {k.count.toLocaleString()} {unit.toLowerCase()}
                </span>
              </div>
            ))}
          </Disclosure>
          <Field label="Key">
            <Select
              label="Key"
              options={["Stitches", "Beads", "Tiles"].map((value) => ({ value, label: value }))}
              value={unit}
              onChange={(v) => setUnit(v as typeof unit)}
            />
          </Field>
          <Field label="Longest side">
            <RangeControl
              label="Longest side"
              value={size}
              min={1}
              max={320}
              step={1}
              onChange={resize}
            />
          </Field>
          <Field label="Color limit">
            <RangeControl
              label="Color limit"
              value={colors}
              min={2}
              max={32}
              step={1}
              onChange={limit}
            />
          </Field>
          <p>
            Open the downloaded file to print a symbol key and numbered sheets. Cells below half
            opacity stay blank.
          </p>
        </>
      )}
      {counts && (
        <>
          <Field label="Check against">
            <Select
              label="Check against"
              value={target}
              onChange={choose}
              options={[
                { value: "", label: "No target" },
                ...Object.keys(THEMES).map((value) => ({ value, label: getThemeName(value) })),
              ]}
            />
          </Field>
          <p>
            {counts.total.toLocaleString()} colors · {counts.visible.toLocaleString()} visible
            pixels{target ? " · " + counts.outside.toLocaleString() + " outside palette" : ""}
          </p>
          <Field
            label="Soft proof"
            hint="Approximate ink spread on warm paper. This preview does not simulate a specific printer."
          >
            <Select
              label="Soft proof"
              value={paper}
              onChange={setPaper}
              options={[
                { value: "screen", label: "Screen" },
                { value: "12", label: "Coated · 12% gain" },
                { value: "22", label: "Uncoated · 22% gain" },
              ]}
            />
          </Field>
          {(target || paper !== "screen") && (
            <div className={s.screen}>
              <canvas ref={proof} aria-label="Soft proof preview" />
            </div>
          )}
          {target && source && (
            <>
              <Button
                onClick={() => downloadBlob(palettePng(source, THEMES[target]), "palette.png")}
              >
                Save palette PNG
              </Button>
              <p>
                Maps visible pixels to the nearest target RGB color and keeps opacity. Counts
                describe the original result. Paper simulation is preview only.
              </p>
            </>
          )}
          <Disclosure label="Tonal range">
            <svg
              viewBox="0 0 128 28"
              role="img"
              aria-label="Luma histogram, shadows to highlights"
              width="100%"
            >
              {counts.histogram.map((count, i) => {
                const h = (28 * count) / Math.max(1, ...counts.histogram);
                return (
                  <rect key={i} x={i * 4} y={28 - h} width={3.5} height={h} fill="currentColor" />
                );
              })}
            </svg>
            <p>
              {counts.low.toLocaleString()} pixels touch 0 · {counts.high.toLocaleString()} touch
              255 in at least one RGB channel. These can indicate clipping.
            </p>
          </Disclosure>
          {counts.total > 64 && <p>Showing the 64 most frequent colors.</p>}
          {counts.rows.map((row) => (
            <div className={s.ink} key={row.hex}>
              <i style={{ background: row.hex }} />
              {row.hex}
              <span>
                {row.off ? "Outside · " : ""}
                {row.count.toLocaleString()}
              </span>
              {((100 * row.count) / counts.visible).toFixed(1)}%
            </div>
          ))}
        </>
      )}
    </Dialog>
  );
}
