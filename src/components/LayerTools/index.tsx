import { useEffect, useRef, useState } from "react";
import {
  Button,
  Field,
  IconButton,
  Popover,
  Select,
  SortGrip,
  useSortable,
  type IconName,
} from "@src/ui";
import { PickColor } from "@src/ui/controls/ColorControl";
import { RangeControl } from "@src/ui/controls/RangeControl";
import { cx } from "@src/ui/cx";
import { SHAPES, type Finish, type Shape } from "utils/bling";
import { FONTS, layerName, type TextFont, type TextLayer } from "utils/layers";
import type { LayerTools as Tools, Tool } from "./useLayerTools";
import s from "./styles.module.css";

const TOOLS: { tool: Tool; icon: IconName; label: string }[] = [
  { tool: "move", icon: "move", label: "Move" },
  { tool: "brush", icon: "brush", label: "Brush" },
  { tool: "eraser", icon: "eraser", label: "Eraser" },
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

const LayerList = ({ tools }: { tools: Tools }) => {
  const { layers, active } = tools;
  const listRef = useRef<HTMLDivElement>(null);
  // The one on top comes first, as in other editors.
  const shown = [...layers].reverse();
  const fromBottom = (index: number) => layers.length - 1 - index;
  const move = (from: number, to: number) => tools.move(fromBottom(from), fromBottom(to));
  const sortable = useSortable(
    shown.map(({ id }) => id),
    move,
  );
  return (
    <div ref={listRef} className={s.panel} data-part="surface" role="group" aria-label="Layers">
      {tools.tool === "sticker" ? <StickerSettings tools={tools} /> : null}
      {active?.kind === "text" && tools.tool !== "sticker" ? (
        <TextSettings key={active.id} layer={active} tools={tools} />
      ) : null}
      {shown.length === 0 ? (
        <p className={s.note}>Paint on the picture, or add text. The filters go over it.</p>
      ) : (
        <ol ref={sortable.listRef} className={s.list} aria-label="Layers, from the top">
          {shown.map((layer, index) => {
            const name = layerName(layer, layers);
            const chosen = layer.id === active?.id;
            return (
              <li key={layer.id} className={cx(sortable.itemClassName, s.row)} data-chosen={chosen}>
                <div className={s.handle} {...sortable.handleProps(index)}>
                  <SortGrip />
                  <button
                    type="button"
                    className={s.name}
                    aria-pressed={chosen}
                    onClick={() => tools.setActiveId(layer.id)}
                    onKeyDown={(event) => {
                      const to = index + (event.key === "ArrowUp" ? -1 : 1);
                      if (!event.altKey || !/^Arrow(Up|Down)$/.test(event.key) || !shown[to])
                        return;
                      event.preventDefault();
                      move(index, to);
                    }}
                  >
                    {name}
                  </button>
                </div>
                <IconButton
                  icon={layer.hidden ? "eyeOff" : "eye"}
                  tip=""
                  label={`${layer.hidden ? "Show" : "Hide"} ${name}`}
                  onClick={() => tools.change(layer.id, { hidden: !layer.hidden })}
                />
                <IconButton
                  icon="trash"
                  tip=""
                  data-danger
                  label={`Remove ${name}`}
                  onClick={() => {
                    tools.remove(layer.id);
                    listRef.current?.querySelector<HTMLElement>("[data-add]")?.focus();
                  }}
                />
              </li>
            );
          })}
        </ol>
      )}
      {active ? (
        <Field label="Opacity">
          <RangeControl
            label="Opacity"
            value={Math.round((active.opacity ?? 1) * 100)}
            min={0}
            max={100}
            onChange={(opacity) => tools.change(active.id, { opacity: opacity / 100 })}
          />
        </Field>
      ) : null}
      <div className={s.adds}>
        <Button data-add disabled={tools.isFull} onClick={tools.addPaint}>
          Add layer
        </Button>
        <Button disabled={tools.isFull} onClick={() => tools.addText()}>
          Add text
        </Button>
      </div>
    </div>
  );
};

/** Floats at the top left of the stage: one button until it is opened. */
export const LayerTools = ({ tools }: { tools: Tools }) => {
  const { open, tool, color } = tools;
  const toggleRef = useRef<HTMLButtonElement>(null);
  const [sizing, setSizing] = useState(false);
  const sizeLabel = tool === "sticker" ? "Sticker size" : "Brush size";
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
          icon={open ? "close" : "pencil"}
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
                className={s.tool}
                aria-pressed={tool === one}
                onClick={() => {
                  tools.setTool(one);
                  if (one === "sticker") tools.setListOpen(true);
                }}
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
                      width: `${Math.min(18, 3 + tools.size * (tool === "sticker" ? 40 : 100))}px`,
                    }}
                  />
                </button>
              }
            >
              <div className={s.size}>
                <RangeControl
                  label={sizeLabel}
                  value={Math.round(tools.size * 1000) / 10}
                  min={0.2}
                  max={tool === "sticker" ? 60 : 20}
                  step={0.2}
                  onChange={(size) => tools.setSize(Math.max(0.002, size / 100))}
                />
              </div>
            </Popover>
            <IconButton
              icon="layers"
              label="Layers"
              className={s.tool}
              aria-expanded={tools.listOpen}
              onClick={() => tools.setListOpen(!tools.listOpen)}
            />
          </div>
        ) : null}
      </div>
      {open && tools.listOpen ? <LayerList tools={tools} /> : null}
    </div>
  );
};
