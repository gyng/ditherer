import { useEffect, useRef, useState } from "react";
import { Button, Field, IconButton, Popover, Select, Switch, type IconName } from "@src/ui";
import { PickColor } from "@src/ui/controls/ColorControl";
import { RangeControl } from "@src/ui/controls/RangeControl";
import { SHAPES, type Finish, type Shape } from "utils/bling";
import { ariaKeys, shortcutLabel, useShortcuts } from "utils/shortcuts";
import { boxOf, FONTS, type ImageLayer, type TextFont, type TextLayer } from "utils/layers";
import { BrushSettings } from "./BrushSettings";
import type { LayerTools as Tools, Tool } from "./useLayerTools";
import s from "./styles.module.css";

const TOOLS: { tool: Tool; icon: IconName; label: string }[] = [
  { tool: "move", icon: "move", label: "Move" },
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

const withKey = (label: string, id: string) => {
  const key = shortcutLabel(id);
  return key ? `${label} (${key})` : label;
};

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
        aria-label="Text"
        rows={2}
        maxLength={2000}
        value={layer.text}
        onChange={(event) => tools.change(layer.id, { text: event.target.value })}
      />
      <Field label="Font">
        <Select
          label="Font"
          value={layer.font}
          options={FONT_OPTIONS}
          onChange={(font) => tools.change(layer.id, { font: font as TextFont })}
        />
      </Field>
      <Field label="Text size">
        <RangeControl
          label="Text size"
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
    <Field label="Size">
      <RangeControl
        label="Size"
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
    <Field label="Sharp pixels">
      <Switch
        label="Sharp pixels"
        checked={Boolean(layer.sharp)}
        onChange={(sharp) => tools.change(layer.id, { sharp })}
      />
    </Field>
  </div>
);

const FINISHES: { value: Finish | null; label: string }[] = [
  { value: null, label: "Plain" },
  { value: "glitter", label: "Glitter" },
  { value: "rainbow", label: "Rainbow" },
];

const StickerSettings = ({ tools }: { tools: Tools }) => (
  <div className={s.text}>
    <div className={s.shapes} role="group" aria-label="Sticker">
      {(Object.keys(SHAPES) as Shape[]).map((shape) => {
        const { label, path, ...more } = SHAPES[shape];
        return (
          <button
            key={shape}
            type="button"
            className={s.shape}
            aria-label={label}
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
        Bling it
      </Button>
      <Button disabled={tools.isFull} onClick={tools.addFrame}>
        Add frame
      </Button>
    </div>
  </div>
);

/** Floats at the top left of the stage: one button until it is opened. */
export const LayerTools = ({ tools }: { tools: Tools }) => {
  const { open, tool, color } = tools;
  // The tips name the keys.
  useShortcuts();
  const toggleRef = useRef<HTMLButtonElement>(null);
  const [sizing, setSizing] = useState(false);
  const sizeLabel = tool === "sticker" ? "Sticker size" : "Brush settings";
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
        aria-label="Paint and text"
      >
        <IconButton
          ref={toggleRef}
          icon={open ? "close" : "brush"}
          label={open ? "Close paint and text" : "Paint and text"}
          aria-expanded={open}
          onClick={() => tools.setOpen(!open)}
        />
        {open ? (
          <div className={s.tools}>
            {TOOLS.map(({ tool: one, icon, label }) => (
              <IconButton
                key={one}
                icon={icon}
                label={label}
                {...(one === "area" && !tools.canAddArea && !tools.areaId
                  ? { tip: "No room for more filters or layers" }
                  : { tip: withKey(label, `tool-${one}`) })}
                aria-keyshortcuts={ariaKeys(`tool-${one}`)}
                className={s.tool}
                aria-pressed={tool === one}
                disabled={one === "area" && !tools.canAddArea && !tools.areaId}
                onClick={() => tools.setTool(one)}
              />
            ))}
            <Popover
              label="Color"
              side="right"
              trigger={
                <button
                  type="button"
                  className={s.color}
                  aria-label={`Color, ${color}`}
                  data-tip="Color"
                >
                  <span data-finish={tools.finish} style={{ background: color }} />
                </button>
              }
            >
              <PickColor label="Color" hex={color} onChange={tools.setColor} />
              <div className={s.finishes} role="group" aria-label="Finish">
                {FINISHES.map(({ value, label }) => (
                  <button
                    key={label}
                    type="button"
                    className={s.finish}
                    aria-pressed={tools.finish === value}
                    onClick={() => tools.setFinish(value)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </Popover>
            <Popover
              label={sizeLabel}
              side="right"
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
        <div className={s.panel} data-part="surface" role="group" aria-label="Stickers">
          <StickerSettings tools={tools} />
        </div>
      ) : null}
      {open && (tool === "text" || tool === "move") && tools.active?.kind === "text" ? (
        <div className={s.panel} data-part="surface" role="group" aria-label="Text settings">
          <TextSettings key={tools.active.id} layer={tools.active} tools={tools} />
        </div>
      ) : null}
      {open && tool === "move" && tools.active?.kind === "image" ? (
        <div className={s.panel} data-part="surface" role="group" aria-label="Image settings">
          <ImageSettings layer={tools.active} tools={tools} />
        </div>
      ) : null}
    </div>
  );
};
