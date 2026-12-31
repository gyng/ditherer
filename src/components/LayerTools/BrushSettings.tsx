import { t } from "@src/i18n";
import { useEffect, useRef } from "react";
import { Button, Disclosure, Field, Switch } from "@src/ui";
import { RangeControl } from "@src/ui/controls/RangeControl";
import { enter } from "@src/ui/enter";
import { hasMotion, springEasing } from "@src/ui/spring";
import { TIPS, type Tip } from "utils/brushes";
import { PATTERNS, type Pattern } from "utils/ditherPattern";
import { drawLayers, type Stroke } from "utils/layers";
import { MOST_TURNS, type Symmetry } from "utils/symmetry";
import { MOST_BRUSHES } from "./savedBrushes";
import type { EraserTip, LayerTools } from "./useLayerTools";
import s from "./styles.module.css";

/** A wave across the sample, as shares of its width and height. */
const WAVE = Array.from({ length: 33 }, (_, index) => {
  const x = 0.1 + (0.8 * index) / 32;
  return [x, 0.5 - Math.sin((index / 32) * Math.PI * 2) * 0.22];
}).flat();
const POP = springEasing({ stiffness: 480, damping: 20 });

/** Something for it to smudge. */
const STRIPES = [0.2, 0.35, 0.5, 0.65, 0.8].map((x): Stroke => ({
  kind: "line",
  color: "#808080",
  size: 0.05,
  points: [x, 0.2, x, 0.8],
}));

/** A stroke with the real brush, painted again whenever a setting changes. */
const Sample = ({ stroke, tall }: { stroke: Partial<Stroke>; tall?: boolean }) => {
  const ref = useRef<HTMLCanvasElement>(null);
  const look = JSON.stringify(stroke);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.max(1, canvas.clientWidth * ratio);
    canvas.height = Math.max(1, canvas.clientHeight * ratio);
    const context = canvas.getContext("2d");
    if (!context) return;
    drawLayers(
      context,
      [
        {
          id: "sample",
          kind: "paint",
          x: 0,
          y: 0,
          strokes: [
            ...(stroke.tip === "smudge" ? STRIPES : []),
            {
              kind: "brush",
              color: "#000000",
              size: 0.1,
              points: WAVE,
              seed: 3,
              ...JSON.parse(look),
            },
          ],
        },
      ],
      { changing: true },
    );
  }, [look]);
  return <canvas ref={ref} className={s.sample} data-tall={tall} aria-hidden="true" />;
};

const ERASER_TIPS: { value: EraserTip; label: string; tip: Tip }[] = [
  { value: "round", label: "Round", tip: "round" },
  { value: "soft", label: "Soft", tip: "soft" },
  { value: "square", label: "Square", tip: "square" },
  { value: "pixel", label: "Pixels", tip: "square" },
];

/** As wide and high in pixels as a sample looks. */
const SAMPLE_GRID: [number, number] = [32, 14];

const percent = (value: number) => Math.round(value * 100);

const symmetryOf = ({ across, down, turns, tile }: Symmetry) =>
  [
    across || down ? t("Mirror") : "",
    turns > 1 ? t("{turns} around the middle", { turns }) : "",
    tile ? t("Tile##the brush repeats") : "",
  ]
    .filter(Boolean)
    .join(", ") || undefined;

/** Brushes that people keep. The one in hand can be taken off the list. */
const SavedBrushes = ({ tools }: { tools: LayerTools }) => {
  const { brush, brushes, size } = tools;
  const inHand = brushes.findIndex(
    (one) =>
      one.size === size &&
      (Object.keys(brush) as (keyof typeof brush)[]).every((key) => one[key] === brush[key]),
  );
  return (
    <>
      {brushes.length > 0 ? (
        <div className={s.tips} role="group" aria-label={t("My brushes")}>
          {brushes.map((one, index) => (
            <button
              key={JSON.stringify(one)}
              ref={enter}
              type="button"
              className={s.tip}
              aria-pressed={index === inHand}
              onClick={() => tools.takeBrush(one)}
            >
              <Sample
                stroke={{
                  ...one,
                  color: tools.color,
                  size: Math.min(0.2, Math.max(0.03, one.size * 2)),
                }}
              />
              {`${t(TIPS[one.tip].label)} ${Math.round(one.size * 1000) / 10}`}
            </button>
          ))}
        </div>
      ) : null}
      <div className={s.adds}>
        {inHand >= 0 ? (
          <Button onClick={() => tools.dropBrush(inHand)}>{t("Remove from my brushes")}</Button>
        ) : (
          <Button disabled={brushes.length >= MOST_BRUSHES} onClick={tools.saveBrush}>
            {t("Save to my brushes")}
          </Button>
        )}
      </div>
    </>
  );
};

/** What the size button opens: the shape of the brush first, and only what that shape can use. */
export const BrushSettings = ({ tools }: { tools: LayerTools }) => {
  const { tool, brush, eraserTip, mirror, inPixels } = tools;
  const color = getComputedStyle(document.documentElement).getPropertyValue("--ui-fg").trim();
  const ink = /^#[0-9a-f]{6}$/i.test(color) ? color : "#808080";
  const tips =
    tool === "brush"
      ? (Object.keys(TIPS) as Tip[]).map((tip) => ({ value: tip, label: TIPS[tip].label, tip }))
      : tool === "eraser"
        ? ERASER_TIPS
        : [];
  const chosen = tool === "eraser" ? eraserTip : brush.tip;
  const percentage = (
    label: string,
    value: number,
    key: "opacity" | "load" | "mix" | "density",
    hint?: string,
  ) => (
    <Field label={label} {...(hint ? { hint } : {})}>
      <RangeControl
        label={label}
        value={percent(value)}
        min={key === "opacity" ? 1 : 0}
        max={100}
        onChange={(next) => tools.changeBrush({ [key]: next / 100 })}
      />
    </Field>
  );
  const sizeLabel = tool === "sticker" ? t("Sticker size") : t("Brush size");
  return (
    <div className={s.brushSettings}>
      {tips.length > 0 ? (
        <div className={s.tips} role="group" aria-label={t("Brush shape")}>
          {tips.map(({ value, label, tip }) => (
            <button
              key={value}
              type="button"
              className={s.tip}
              aria-pressed={chosen === value}
              onClick={(event) => {
                if (tool === "eraser") tools.setEraserTip(value as EraserTip);
                else tools.changeBrush({ tip: value as Tip });
                const canvas = event.currentTarget.querySelector("canvas");
                if (canvas && hasMotion(canvas))
                  canvas.animate?.([{ scale: 0.8 }, { scale: 1 }], POP);
              }}
            >
              <Sample
                stroke={{ tip, color: ink, size: 0.16, ...(tip === "oil" ? { load: 0.35 } : {}) }}
              />
              {t(label)}
            </button>
          ))}
        </div>
      ) : null}
      {tool === "pencil" ? (
        <>
          <div className={s.tips} role="group" aria-label={t("Pattern")}>
            {[null, ...(Object.keys(PATTERNS) as Pattern[])].map((pattern) => (
              <button
                key={pattern}
                type="button"
                className={s.tip}
                aria-pressed={tools.pattern === pattern}
                onClick={() => tools.setPattern(pattern)}
              >
                <Sample
                  stroke={{
                    kind: "pencil",
                    color: ink,
                    size: 6 / SAMPLE_GRID[0],
                    grid: SAMPLE_GRID,
                    ...(pattern ? { dither: { pattern, amount: tools.shade } } : {}),
                  }}
                />
                {pattern ? t(PATTERNS[pattern].label) : t("Solid")}
              </button>
            ))}
          </div>
          {tools.pattern ? (
            <Field label={t("Shade")} hint={t("How many of the pixels are colored")}>
              <RangeControl
                label={t("Shade")}
                value={percent(tools.shade)}
                min={3}
                max={100}
                onChange={(next) => tools.setShade(next / 100)}
              />
            </Field>
          ) : null}
        </>
      ) : null}
      {tool === "brush" ? (
        <Sample
          tall
          stroke={{
            ...brush,
            color: tools.color,
            size: Math.min(0.16, Math.max(0.02, tools.size * 1.5)),
          }}
        />
      ) : null}
      {tool === "fill" ? (
        <p className={s.hint}>
          {t("Fills an area of the chosen paint layer, up to the lines around it.")}
        </p>
      ) : inPixels ? (
        <Field label={sizeLabel}>
          <RangeControl
            label={sizeLabel}
            value={tools.pixels}
            min={1}
            max={32}
            onChange={tools.setPixels}
          />
        </Field>
      ) : (
        <Field label={sizeLabel}>
          <RangeControl
            label={sizeLabel}
            value={Math.round(tools.size * 1000) / 10}
            min={0.2}
            max={tool === "sticker" ? 60 : 20}
            step={0.2}
            onChange={(size) => tools.setSize(Math.max(0.002, size / 100))}
          />
        </Field>
      )}
      {tool === "brush" && brush.tip !== "smudge"
        ? percentage(t("Opacity"), brush.opacity, "opacity")
        : null}
      {tool === "brush" && brush.tip === "smudge" ? (
        <>
          {percentage(t("Strength"), brush.mix, "mix", t("How far it drags the paint"))}
          <p className={s.hint}>{t("Smudges what is painted on the chosen layer.")}</p>
        </>
      ) : null}
      {tool === "brush" && brush.tip === "watercolor" ? (
        <>
          {percentage(t("Pigment"), brush.load, "load", t("How strong the color is"))}
          {percentage(
            t("Water"),
            brush.mix,
            "mix",
            t("How far the wash runs, and how uneven it dries"),
          )}
        </>
      ) : null}
      {tool === "brush" && (brush.tip === "oil" || brush.tip === "gouache") ? (
        <>
          {percentage(
            t("Paint##on the brush"),
            brush.load,
            "load",
            t("How much the bristles hold before they run dry"),
          )}
          {percentage(
            t("Mixing"),
            brush.mix,
            "mix",
            t("How much paint they pick up from the layer"),
          )}
        </>
      ) : null}
      {tool === "brush" && /^(spray|chalk|charcoal)$/.test(brush.tip)
        ? percentage(t("Density"), brush.density, "density")
        : null}
      {tool === "brush" ? <SavedBrushes tools={tools} /> : null}
      {tools.hasPen ? (
        <Field
          label={t("Draw with fingers")}
          hint={t("Off, a finger moves the picture and only the pen draws")}
        >
          <Switch
            label={t("Draw with fingers")}
            checked={!tools.fingersPan}
            onChange={(draws) => tools.setFingersPan(!draws)}
          />
        </Field>
      ) : null}
      <Disclosure label={t("Symmetry")} summary={symmetryOf(mirror)}>
        <Field label={t("Mirror sideways")}>
          <Switch
            label={t("Mirror sideways")}
            checked={mirror.across}
            onChange={(across) => tools.setMirror({ ...mirror, across })}
          />
        </Field>
        <Field label={t("Mirror up and down")}>
          <Switch
            label={t("Mirror up and down")}
            checked={mirror.down}
            onChange={(down) => tools.setMirror({ ...mirror, down })}
          />
        </Field>
        <Field
          label={t("Around the middle")}
          hint={t("How often a stroke is repeated in a circle")}
        >
          <RangeControl
            label={t("Around the middle")}
            value={mirror.turns}
            min={1}
            max={MOST_TURNS}
            onChange={(turns) => tools.setMirror({ ...mirror, turns })}
          />
        </Field>
        <Field
          label={t("Seamless tile")}
          hint={t(
            "What crosses an edge comes in at the other side, so that copies of the picture fit together",
          )}
        >
          <Switch
            label={t("Seamless tile")}
            checked={mirror.tile}
            onChange={(tile) => tools.setMirror({ ...mirror, tile })}
          />
        </Field>
      </Disclosure>
    </div>
  );
};
