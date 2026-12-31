import { t } from "@src/i18n";
import { useEffect, useReducer, useRef, useState } from "react";
import { RgbaColorPicker, type RgbaColor } from "react-colorful";
import { findMatchingThemeKey, rgba, THEMES } from "@gyng/ditherer-filters";
import {
  downloadPalette,
  EXTRACT_ALGORITHMS,
  extractFromImage,
  LAB_ADAPT_AVERAGE,
  PALETTE_FAVORITES_KEY,
  PALETTE_RECENTS_KEY,
  readPaletteNames,
  rememberRecentPalette,
  SAVED_PALETTE_PREFIX,
  savedPaletteKey,
  toggleFavoritePalette,
  type ExtractMode,
  type PaletteColor,
} from "./paletteHelpers";
import { Button } from "../Button";
import { Dialog } from "../Dialog";
import { Field, TextField } from "../Field";
import { Icon } from "../Icon";
import { IconButton } from "../IconButton";
import { ContextMenu, Menu, MenuItem, useContextMenu } from "../Menu";
import { Popover } from "../Popover";
import { Select } from "../Select";
import { randomPalette } from "./randomColors";
import { ThemePicker, themeTip } from "./ThemePicker";
import { useSwatchMotion } from "./useSwatchMotion";
import { COMMAND_KEY, useSwatchSelection } from "./useSwatchSelection";
import shared from "./FilterControls.module.css";
import s from "./PaletteColors.module.css";

export type PaletteColorsProps = {
  colors: PaletteColor[];
  inputCanvas?: HTMLCanvasElement | null | undefined;
  onAdd: (color: PaletteColor) => void;
  archivedTheme?: unknown;
  onChange: (colors: PaletteColor[], theme?: string) => void;
  onSave: (name: string, colors: PaletteColor[]) => void;
  onDelete: (name: string) => void;
};

const cssColor = ([r, g, b, a = 255]: PaletteColor) => `rgb(${r} ${g} ${b} / ${a / 255})`;

const parsePalette = (text: string): PaletteColor[] | null => {
  try {
    const parsed: unknown = JSON.parse(text);
    const isColor = (entry: unknown): entry is PaletteColor =>
      Array.isArray(entry) &&
      entry.length >= 3 &&
      entry.every((channel) => typeof channel === "number");
    return Array.isArray(parsed) && parsed.length > 0 && parsed.every(isColor)
      ? parsed.map(([r, g, b, a = 255]) => [r, g, b, a])
      : null;
  } catch {
    return null;
  }
};

const toPicker = ([r, g, b, a = 255]: PaletteColor): RgbaColor => ({ r, g, b, a: a / 255 });
const fromPicker = ({ r, g, b, a }: RgbaColor) =>
  rgba(r, g, b, Math.round(a * 255)) as PaletteColor;

const CHANNELS = [
  ["Red", "r", 255],
  ["Green", "g", 255],
  ["Blue", "b", 255],
  ["Alpha", "a", 1],
] as const;

const ColorPicker = ({
  color,
  onChange,
}: {
  color: RgbaColor;
  onChange: (color: RgbaColor) => void;
}) => (
  <>
    <RgbaColorPicker color={color} onChange={onChange} />
    <div className={s.channels}>
      {CHANNELS.map(([label, key, max]) => (
        <TextField
          key={key}
          label={label}
          type="number"
          min={0}
          max={max}
          step={max === 1 ? 0.01 : 1}
          value={max === 1 ? Math.round(color[key] * 100) / 100 : color[key]}
          onChange={(event) =>
            onChange({
              ...color,
              [key]: Math.min(max, Math.max(0, Number(event.target.value) || 0)),
            })
          }
        />
      ))}
    </div>
  </>
);

const AddColor = ({ onAdd }: { onAdd: PaletteColorsProps["onAdd"] }) => {
  const [color, setColor] = useState<RgbaColor>({ r: 255, g: 0, b: 0, a: 1 });
  return (
    <Popover
      label={t("Add color")}
      align="end"
      trigger={
        <button
          type="button"
          className={s.add}
          aria-label={t("Add color")}
          data-tip={t("Add color")}
        >
          <Icon name="plus" />
        </button>
      }
    >
      <div className={shared.picker}>
        <ColorPicker color={color} onChange={setColor} />
        <div className={s.addRow}>
          <span
            className={shared.chip}
            style={{ background: `rgb(${color.r} ${color.g} ${color.b} / ${color.a})` }}
          />
          <Button onClick={() => onAdd(fromPicker(color))}>{t("Add to palette")}</Button>
        </div>
      </div>
    </Popover>
  );
};

const ExtractColors = ({
  inputCanvas,
  onChange,
}: Pick<PaletteColorsProps, "inputCanvas" | "onChange">) => {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<ExtractMode>(LAB_ADAPT_AVERAGE);
  const [count, setCount] = useState("16");
  const [empty, setEmpty] = useState(false);
  const ticket = useRef(0);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setBusy(false);
    return () => {
      ticket.current++;
    };
  }, [inputCanvas, mode, count, open]);
  return (
    <Popover
      label={t("Extract from image")}
      open={open}
      onOpenChange={(next) => {
        setEmpty(false);
        setOpen(next);
      }}
      trigger={<Button>{t("Extract")}</Button>}
    >
      <form
        className={s.extract}
        onSubmit={async (event) => {
          event.preventDefault();
          const current = ++ticket.current;
          const pending = extractFromImage(inputCanvas, mode, Number(count));
          if (pending instanceof Promise) setBusy(true);
          const colors = pending instanceof Promise ? await pending.catch(() => null) : pending;
          if (ticket.current !== current) return;
          setBusy(false);
          if (!colors) {
            setEmpty(true);
            return;
          }
          onChange(colors);
          setOpen(false);
        }}
      >
        <Field label={t("Method")}>
          <Select
            label={t("Method")}
            value={mode}
            onChange={(next) => setMode(next as ExtractMode)}
            options={EXTRACT_ALGORITHMS.map(({ name, value }) => ({ value, label: name }))}
          />
        </Field>
        <Field label={t("Colors")}>
          <TextField
            label={t("Number of colors")}
            type="number"
            className={s.count}
            min={1}
            max={256}
            required
            value={count}
            onChange={(event) => setCount(event.target.value)}
          />
        </Field>
        {empty && <p role="status">{t("No visible pixels to extract.")}</p>}
        <Button type="submit" disabled={!inputCanvas || busy}>
          {busy
            ? t("Extracting…")
            : inputCanvas
              ? t("Extract from image")
              : t("Open an image first")}
        </Button>
      </form>
    </Popover>
  );
};

const ImportDialog = ({
  onChange,
  onClose,
}: {
  onChange: PaletteColorsProps["onChange"];
  onClose: () => void;
}) => {
  const [text, setText] = useState("");
  const [failed, setFailed] = useState(false);
  return (
    <Dialog
      title={t("Import palette")}
      size="small"
      onClose={onClose}
      footer={
        <Button
          onClick={() => {
            const colors = parsePalette(text);
            if (!colors) return setFailed(true);
            onChange(colors);
            onClose();
          }}
        >
          {t("Import")}
        </Button>
      }
    >
      <textarea
        data-part="text-field"
        className={shared.textArea}
        aria-label={t("Palette JSON")}
        aria-invalid={failed}
        placeholder="[[0, 0, 0, 255], [255, 255, 255, 255]]"
        rows={6}
        spellCheck={false}
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          setFailed(false);
        }}
      />
      <p className={s.error} role="alert">
        {failed ? t("Not a palette. Paste a JSON list of [r, g, b, a] colors.") : null}
      </p>
    </Dialog>
  );
};

const SaveDialog = ({
  onSave,
  onClose,
}: {
  onSave: (key: string) => void;
  onClose: () => void;
}) => {
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const save = () => {
    const key = savedPaletteKey(name.trim());
    if (!key) return setError(name.trim() ? "That name is taken." : "Enter a name.");
    try {
      onSave(key);
    } catch {
      setError("Could not save in this browser. Use Palette actions → Export to keep a file.");
      return;
    }
    onClose();
  };
  return (
    <Dialog
      title={t("Save palette")}
      size="small"
      onClose={onClose}
      footer={<Button onClick={save}>{t("Save")}</Button>}
    >
      <TextField
        label={t("Palette name")}
        placeholder={t("Name")}
        aria-invalid={!!error}
        value={name}
        onChange={(event) => {
          setName(event.target.value);
          setError("");
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") save();
        }}
      />
      <p className={s.error} role="alert">
        {error}
      </p>
    </Dialog>
  );
};

/** Editor for a palette's color list: swatches, then ways to fill it and to keep it. */
export const PaletteColors = ({
  colors,
  archivedTheme,
  inputCanvas,
  onAdd,
  onChange,
  onSave,
  onDelete,
}: PaletteColorsProps) => {
  const [favorites, setFavorites] = useState(() => readPaletteNames(PALETTE_FAVORITES_KEY));
  const [recents, setRecents] = useState(() => readPaletteNames(PALETTE_RECENTS_KEY));
  const [dialog, setDialog] = useState<"import" | "save" | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  // Saving and deleting change THEMES in place, which React cannot see.
  const [, refresh] = useReducer((count: number) => count + 1, 0);

  const swatchesRef = useSwatchMotion(colors);
  const theme = findMatchingThemeKey(colors, archivedTheme);
  const swatchRef = useRef<HTMLButtonElement | null>(null);
  const edited = editing === null ? undefined : colors[editing];
  const swatchAt = (index: number) =>
    (swatchesRef.current?.children[index] as HTMLButtonElement | undefined) ?? null;

  const edit = (index: number) => {
    swatchRef.current = swatchAt(index);
    setEditing(index);
  };
  const selection = useSwatchSelection({
    count: colors.length,
    onOpen: (index) => (index === editing ? setEditing(null) : edit(index)),
    onRemove: (chosen) => {
      setEditing(null);
      // A picture cannot be drawn with no colors at all.
      const indices = chosen.length < colors.length ? chosen : chosen.filter(Boolean);
      if (indices.length === 0) return;
      onChange(colors.filter((_, index) => !indices.includes(index)));
      // The last swatches are the ones that go, wherever the colors came from.
      swatchAt(
        Math.max(0, Math.min(Math.min(...indices), colors.length - indices.length - 1)),
      )?.focus();
    },
  });
  const { selected } = selection;
  const contextMenu = useContextMenu<number>();
  const clicked = contextMenu.at?.target;
  // An undo can take the color away while its menu is open.
  const clickedGone = clicked !== undefined && !colors[clicked];
  useEffect(() => {
    if (clickedGone) contextMenu.close();
  }, [clickedGone]);
  /** With other colors altogether, so what was selected is gone. */
  const replace = (next: PaletteColor[], name?: string) => {
    selection.clear();
    setEditing(null);
    onChange(next, name);
  };

  return (
    <>
      <div ref={swatchesRef} className={s.swatches} role="group" aria-label={t("Palette colors")}>
        {colors.map((color, index) => (
          <button
            key={index}
            type="button"
            className={s.swatch}
            style={{ background: cssColor(color) }}
            data-tip={t(
              "{color}\nClick to edit, {COMMAND_KEY}-click to remove, Shift-click to select several.",
              { color: color.join(", "), COMMAND_KEY },
            )}
            aria-label={t("Color {value}, {color}", { value: index + 1, color: color.join(" ") })}
            {...selection.swatchProps(index)}
            data-long-press
            onContextMenu={(event) => {
              contextMenu.open(event, index);
              event.stopPropagation();
            }}
          />
        ))}
        <AddColor onAdd={onAdd} />
        <button
          type="button"
          className={s.add}
          aria-label={t("Random colors")}
          data-tip={t("Random colors")}
          onClick={() => replace(randomPalette(Math.max(2, colors.length)) as PaletteColor[])}
        >
          <Icon name="dice" />
        </button>
      </div>
      {contextMenu.at && clicked !== undefined && colors[clicked] ? (
        <ContextMenu
          at={contextMenu.at}
          onClose={contextMenu.close}
          label={t("Color {value} actions", { value: clicked + 1 })}
        >
          <MenuItem onSelect={() => edit(clicked)}>{t("Edit")}</MenuItem>
          <MenuItem
            onSelect={() => {
              selection.clear();
              setEditing(null);
              onChange(
                colors.flatMap((color, index) =>
                  index === clicked ? [color, [...color] as PaletteColor] : [color],
                ),
              );
            }}
          >
            {t("Duplicate")}
          </MenuItem>
          <MenuItem
            danger
            disabled={colors.length < 2}
            onSelect={() => selection.remove(selected.includes(clicked) ? selected : [clicked])}
          >
            {selected.includes(clicked) && selected.length > 1
              ? t("Remove {length} colors", { length: selected.length })
              : t("Remove")}
          </MenuItem>
        </ContextMenu>
      ) : null}
      {edited && editing !== null ? (
        <Popover
          label={t("Edit color {value}", { value: editing + 1 })}
          anchor={{ ref: swatchRef, within: swatchesRef }}
          open
          onOpenChange={() => setEditing(null)}
        >
          <div className={shared.picker}>
            <ColorPicker
              color={toPicker(edited)}
              onChange={(color) =>
                onChange(colors.map((old, index) => (index === editing ? fromPicker(color) : old)))
              }
            />
          </div>
        </Popover>
      ) : null}
      {selected.length > 0 ? (
        <div className={s.actions}>
          <span role="status">
            {selected.length === 1
              ? colors[selected[0]].join(", ")
              : t("{length} colors selected", { length: selected.length })}
          </span>
          {selected.length === 1 ? (
            <Button onClick={() => edit(selected[0])}>{t("Edit")}</Button>
          ) : null}
          <Button onClick={() => selection.remove(selected)}>{t("Remove")}</Button>
        </div>
      ) : null}
      <Field label={t("Theme")} hint={theme ? themeTip(theme) : undefined}>
        <ThemePicker
          current={theme}
          favorites={favorites}
          recents={recents}
          onFavorite={(name) => setFavorites(toggleFavoritePalette(favorites, name))}
          onSelect={(name) => {
            setRecents(rememberRecentPalette(recents, name));
            replace(THEMES[name], name);
          }}
        />
      </Field>
      <div className={s.sources}>
        <ExtractColors inputCanvas={inputCanvas} onChange={replace} />
        <Button onClick={() => setDialog("import")}>{t("Import")}</Button>
        <Menu
          label={t("Palette actions")}
          trigger={<IconButton icon="more" label={t("Palette actions")} />}
        >
          {theme ? (
            <MenuItem onSelect={() => setFavorites(toggleFavoritePalette(favorites, theme))}>
              {favorites.includes(theme) ? t("Unfavorite") : t("Favorite")}
            </MenuItem>
          ) : (
            <MenuItem onSelect={() => setDialog("save")}>{t("Save")}</MenuItem>
          )}
          <MenuItem onSelect={() => downloadPalette(colors)}>{t("Export")}</MenuItem>
          {theme?.startsWith(SAVED_PALETTE_PREFIX) ? (
            <MenuItem
              danger
              onSelect={() => {
                onDelete(theme);
                refresh();
              }}
            >
              {t("Delete")}
            </MenuItem>
          ) : null}
        </Menu>
      </div>
      {dialog === "import" ? (
        <ImportDialog onChange={replace} onClose={() => setDialog(null)} />
      ) : null}
      {dialog === "save" ? (
        <SaveDialog
          onSave={(key) => {
            onSave(key, colors);
            refresh();
          }}
          onClose={() => setDialog(null)}
        />
      ) : null}
    </>
  );
};
