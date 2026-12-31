import { t } from "@src/i18n";
import { useEffect, useRef, useState } from "react";
import { Button, Field, IconButton, Popover, Select, Switch, type IconName } from "@src/ui";
import { cx } from "@src/ui/cx";
import { PickColor } from "@src/ui/controls/ColorControl";
import { RangeControl } from "@src/ui/controls/RangeControl";
import { SHAPES, type Finish, type Shape } from "utils/bling";
import { ariaKeys, useShortcuts, withKey } from "utils/shortcuts";
import { boxOf, FONTS, type ImageLayer, type TextFont, type TextLayer } from "utils/layers";
import { BrushSettings } from "./BrushSettings";
import type { LayerTools as Tools, SelectShape, Tool } from "./useLayerTools";
import s from "./styles.module.css";

const TOOLS: { tool: Tool; icon: IconName; label: string }[] = [
  { tool: "move", icon: "move", label: "Move" },
  { tool: "select", icon: "select", label: "Select" },
  { tool: "brush", icon: "brush", label: "Brush" },
  { tool: "pencil", icon: "pencil", label: "Pencil" },
  { tool: "area", icon: "areaBrush", label: "Filter brush" },
  { tool: "eraser", icon: "eraser", label: "Eraser" },
  { tool: "fill", icon: "fill", label: "Fill" },
  { tool: "line", icon: "line", label: "Line" },
  { tool: "box", icon: "box", label: "Rectangle" },
  { tool: "text", icon: "text", label: "Text" },
  { tool: "sticker", icon: "sticker", label: "Stickers" },
];

const FONT_OPTIONS = Object.entries(FONTS).map(([value, { label }]) => ({ value, label }));

const TextSettings = ({ layer, tools }: { layer: TextLayer; tools: Tools }) => {
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (tools.writing) fieldRef.current?.select();
  }, [tools.writing]);
  return (
    <div className={s.text}>
      <textarea
        ref={fieldRef}
        data-part="text-field"
        className={s.words}
        aria-label={t("Text")}
        rows={2}
        maxLength={2000}
        value={layer.text}
        onChange={(event) => tools.change(layer.id, { text: event.target.value })}
      />
      <Field label={t("Font")}>
        <Select
          label={t("Font")}
          value={layer.font}
          options={FONT_OPTIONS}
          onChange={(font) => tools.change(layer.id, { font: font as TextFont })}
        />
      </Field>
      <Field label={t("Text size")}>
        <RangeControl
          label={t("Text size")}
          value={Math.round(layer.size * 100)}
          min={1}
          max={50}
          onChange={(size) => tools.change(layer.id, { size: size / 100 })}
        />
      </Field>
    </div>
  );
};

const ImageSettings = ({ layer, tools }: { layer: ImageLayer; tools: Tools }) => (
  <div className={s.text}>
    <Field label={t("Size")}>
      <RangeControl
        label={t("Size")}
        value={Math.round(layer.size * 100)}
        min={1}
        max={300}
        onChange={(percent) => {
          // From its middle, so that it stays where it is.
          const size = percent / 100;
          const { width, height } = boxOf(layer, 1, tools.shapeOfPicture);
          const grown = size / layer.size;
          tools.change(layer.id, {
            size,
            x: layer.x + (width - width * grown) / 2,
            y: layer.y + (height - height * grown) / 2,
          });
        }}
      />
    </Field>
    <Field label={t("Sharp pixels")}>
      <Switch
        label={t("Sharp pixels")}
        checked={Boolean(layer.sharp)}
        onChange={(sharp) => tools.change(layer.id, { sharp })}
      />
    </Field>
  </div>
);

const SELECT_SHAPES: { value: SelectShape; label: string }[] = [
  { value: "box", label: "Box" },
  { value: "lasso", label: "Lasso" },
];

const SelectSettings = ({ tools, onCrop }: { tools: Tools; onCrop: (() => void) | null }) => {
  const { piece, selection } = tools;
  return (
    <div className={s.text}>
      {piece ? null : (
        <div className={s.finishes} role="group" aria-label={t("Shape of the selection")}>
          {SELECT_SHAPES.map(({ value, label }) => (
            <button
              key={value}
              type="button"
              className={s.finish}
              aria-pressed={tools.selectShape === value}
              data-tip={
                tools.active?.kind === "paint"
                  ? t("Drag around a part of this layer, then drag it away")
                  : t("Drag around a part of the picture, then drag a copy of it away")
              }
              onClick={() => tools.setSelectShape(value)}
            >
              {t(label)}
            </button>
          ))}
        </div>
      )}
      {piece ? (
        <div className={s.adds}>
          <Button variant="solid" onClick={tools.putDown}>
            {t("Done")}
          </Button>
          <Button onClick={() => tools.change(piece.id, { flip: !piece.flip })}>{t("Flip")}</Button>
          <Button disabled={tools.isFull} onClick={tools.duplicatePiece}>
            {t("Duplicate")}
          </Button>
          {piece.from ? <Button onClick={tools.keepPiece}>{t("New layer")}</Button> : null}
        </div>
      ) : null}
      {piece || selection ? (
        <div className={s.adds}>
          <Button disabled={!tools.canDelete} onClick={tools.deletePiece}>
            {t("Delete")}
          </Button>
          {selection ? (
            <>
              {onCrop ? <Button onClick={onCrop}>{t("Crop")}</Button> : null}
              <Button onClick={() => tools.setSelection(null)}>{t("Deselect")}</Button>
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
};

const FINISHES: { value: Finish | null; label: string }[] = [
  { value: null, label: "Plain" },
  { value: "glitter", label: "Glitter" },
  { value: "rainbow", label: "Rainbow" },
];

const StickerSettings = ({ tools }: { tools: Tools }) => (
  <div className={s.text}>
    <div className={s.shapes} role="group" aria-label={t("Sticker")}>
      {(Object.keys(SHAPES) as Shape[]).map((shape) => {
        const { label, path, ...more } = SHAPES[shape];
        return (
          <button
            key={shape}
            type="button"
            className={s.shape}
            aria-label={t(label)}
            aria-pressed={tools.shape === shape}
            onClick={() => tools.setShape(shape)}
          >
            <svg viewBox="-1.25 -1.25 2.5 2.5" aria-hidden="true">
              <path d={path} fill={tools.color} />
              {"detail" in more ? <path className={s.detail} d={more.detail} /> : null}
            </svg>
          </button>
        );
      })}
    </div>
    <div className={s.adds}>
      <Button variant="solid" disabled={!tools.canBling} onClick={tools.blingIt}>
        {t("Bling it")}
      </Button>
      <Button disabled={tools.isFull} onClick={tools.addFrame}>
        {t("Add frame")}
      </Button>
    </div>
  </div>
);

/** Floats at the top left of the stage: one button until it is opened. */
export const LayerTools = ({
  tools,
  onCrop,
}: {
  tools: Tools;
  /** Null for a video, which keeps its size. */
  onCrop: (() => void) | null;
}) => {
  const { open, tool, color } = tools;
  // The tips name the keys.
  useShortcuts();
  const toggleRef = useRef<HTMLButtonElement>(null);
  const [sizing, setSizing] = useState(false);
  // The tools lie across the picture there, and there is no room beside them.
  const across = window.matchMedia?.("(max-width: 960px)").matches ?? false;
  const sizeLabel = tool === "sticker" ? t("Sticker size") : t("Brush settings");
  const wasOpenRef = useRef(open);
  useEffect(() => {
    // What had the focus went away with the tools.
    if (wasOpenRef.current && !open && document.activeElement === document.body)
      toggleRef.current?.focus();
    wasOpenRef.current = open;
  }, [open]);
  return (
    <div
      className={s.root}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented || !open) return;
        event.stopPropagation();
        tools.setOpen(false);
      }}
    >
      <div
        className={s.bar}
        data-part="surface"
        data-expanded={open}
        role="toolbar"
        aria-label={t("Paint and text")}
      >
        <IconButton
          ref={toggleRef}
          icon={open ? "close" : "brush"}
          label={open ? t("Close paint and text") : t("Paint and text")}
          aria-expanded={open}
          onClick={() => tools.setOpen(!open)}
        />
        {open ? (
          <div className={s.tools}>
            {TOOLS.map(({ tool: one, icon, label }) => (
              <IconButton
                key={one}
                icon={icon}
                label={t(label)}
                {...(one === "area" && !tools.canAddArea && !tools.areaId
                  ? { tip: t("No room for more filters or layers") }
                  : { tip: withKey(t(label), `tool-${one}`) })}
                aria-keyshortcuts={ariaKeys(`tool-${one}`)}
                className={s.tool}
                aria-pressed={tool === one}
                disabled={one === "area" && !tools.canAddArea && !tools.areaId}
                onClick={() => tools.setTool(one)}
              />
            ))}
            <Popover
              label={t("Color")}
              side={across ? "bottom" : "right"}
              trigger={
                <button
                  type="button"
                  className={s.color}
                  aria-label={t("Color, {color}", { color })}
                  data-tip={t("Color")}
                >
                  <span data-finish={tools.finish} style={{ background: color }} />
                </button>
              }
            >
              <PickColor label={t("Color")} hex={color} onChange={tools.setColor} />
              {tools.palette.length > 0 ? (
                <div className={s.palette} role="group" aria-label={t("Colors of the filter")}>
                  {tools.palette.map((one) => (
                    <button
                      key={one}
                      type="button"
                      aria-label={one}
                      aria-pressed={one === color.toLowerCase()}
                      style={{ background: one }}
                      onClick={() => tools.setColor(one)}
                    />
                  ))}
                </div>
              ) : null}
              <div className={s.finishes} role="group" aria-label={t("Finish")}>
                {FINISHES.map(({ value, label }) => (
                  <button
                    key={label}
                    type="button"
                    className={s.finish}
                    aria-pressed={tools.finish === value}
                    onClick={() => tools.setFinish(value)}
                  >
                    {t(label)}
                  </button>
                ))}
              </div>
            </Popover>
            <Popover
              label={sizeLabel}
              side={across ? "bottom" : "right"}
              open={sizing}
              onOpenChange={setSizing}
              trigger={
                <button
                  type="button"
                  className={s.color}
                  aria-label={sizeLabel}
                  data-tip={sizeLabel}
                >
                  <i
                    style={{
                      width: `${Math.min(18, tools.inPixels ? 2 + tools.pixels : 3 + tools.size * (tool === "sticker" ? 40 : 100))}px`,
                      ...(tools.inPixels ? { borderRadius: 0 } : {}),
                    }}
                  />
                </button>
              }
            >
              <BrushSettings tools={tools} />
            </Popover>
          </div>
        ) : null}
      </div>
      {open && tool === "sticker" ? (
        <div className={s.panel} data-part="surface" role="group" aria-label={t("Stickers")}>
          <StickerSettings tools={tools} />
        </div>
      ) : null}
      {open && (tool === "text" || tool === "move") && tools.active?.kind === "text" ? (
        <div className={s.panel} data-part="surface" role="group" aria-label={t("Text settings")}>
          <TextSettings key={tools.active.id} layer={tools.active} tools={tools} />
        </div>
      ) : null}
      {open && tool === "select" ? (
        <div
          className={cx(s.panel, s.compact)}
          data-part="surface"
          role="group"
          aria-label={t("Selection")}
        >
          <SelectSettings tools={tools} onCrop={onCrop} />
        </div>
      ) : null}
      {open && tool === "move" && tools.active?.kind === "image" ? (
        <div className={s.panel} data-part="surface" role="group" aria-label={t("Image settings")}>
          <ImageSettings layer={tools.active} tools={tools} />
        </div>
      ) : null}
    </div>
  );
};
