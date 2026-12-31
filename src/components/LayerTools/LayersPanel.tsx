import { t } from "@src/i18n";
import { useEffect, useRef, useState } from "react";
import {
  Button,
  ContextMenu,
  Field,
  Heading,
  IconButton,
  Menu,
  MenuItem,
  MenuSeparator,
  Select,
  SortGrip,
  Switch,
  TextField,
  useContextMenu,
  useSortable,
} from "@src/ui";
import { RangeControl } from "@src/ui/controls/RangeControl";
import { cx } from "@src/ui/cx";
import { enter } from "@src/ui/enter";
import { hasMotion, springEasing } from "@src/ui/spring";
import { withViewTransition } from "@src/ui/viewTransition";
import { useSettle } from "components/ChainColumn/useSettle";
import { BLENDS, drawLayers, layerName, MOST_NAME, type Blend, type Layer } from "utils/layers";
import type { ChainEntry } from "reducers/filters";
import type { LayerTools } from "./useLayerTools";
import s from "./LayersPanel.module.css";

const THUMB = 72;
const POP = springEasing({ stiffness: 520, damping: 16 });

/** What a thumbnail pops for. Settings change with every step of a slider, and must not. */
const contentOf = (layer: Layer | undefined) =>
  !layer ? "" : "strokes" in layer ? layer.strokes.length : layer.kind === "text" ? layer.text : "";

/** A layer alone, or the picture where there is none. */
const Thumb = ({ layer, picture }: { layer?: Layer; picture: HTMLCanvasElement | null }) => {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawnRef = useRef(contentOf(layer));
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !picture?.width) return;
    // It gives a little when something is painted on the layer.
    if (drawnRef.current !== contentOf(layer) && hasMotion(canvas))
      canvas.animate?.([{ scale: 0.86 }, { scale: 1 }], POP);
    drawnRef.current = contentOf(layer);
    const scale = THUMB / Math.max(picture.width, picture.height);
    canvas.width = Math.max(1, Math.round(picture.width * scale));
    canvas.height = Math.max(1, Math.round(picture.height * scale));
    const context = canvas.getContext("2d");
    if (!context) return;
    if (layer) drawLayers(context, [{ ...layer, hidden: false }], { changing: true, areas: true });
    else context.drawImage(picture, 0, 0, canvas.width, canvas.height);
  }, [layer, picture, picture?.width, picture?.height]);
  return <canvas ref={ref} className={s.thumb} data-empty={Boolean(layer)} aria-hidden="true" />;
};

const namesOf = (chain: ChainEntry[], area: string | undefined) =>
  chain
    .filter((entry) => entry.area === area)
    .map(({ displayName }) => displayName)
    .join(", ");

const focusAll = (field: HTMLInputElement | null) => {
  if (!field || field === document.activeElement) return;
  field.focus();
  field.select();
};

export const LayersPanel = ({
  tools,
  chain,
  picture,
  onOpenFilters,
  onAddPicture,
}: {
  tools: LayerTools;
  /** The filters of the picture and of every area. */
  chain: ChainEntry[];
  picture: HTMLCanvasElement | null;
  onOpenFilters: () => void;
  onAddPicture: (file: File) => void;
}) => {
  const fileRef = useRef<HTMLInputElement>(null);
  // Of the frame that is chosen, if there are frames.
  const { visible: layers, active, areaId } = tools;
  const listRef = useSettle(layers.map(({ id }) => id).join());
  // Its row may go away under the mouse.
  const { setPointedId } = tools;
  useEffect(() => () => setPointedId(null), [setPointedId]);
  // The one on top comes first, as in other editors.
  const shown = [...layers].reverse();
  const fromBottom = (index: number) => layers.length - 1 - index;
  const move = (from: number, to: number) => tools.move(fromBottom(from), fromBottom(to));
  const sortable = useSortable(
    shown.map(({ id }) => id),
    move,
  );
  const [renaming, setRenaming] = useState<string | null>(null);
  const rowOf = (id: string) => listRef.current?.querySelector<HTMLElement>(`[data-layer="${id}"]`);
  // Elsewhere is where a click or Tab went, and the focus stays there.
  const endedByKeyRef = useRef(false);
  const rename = (id: string, text: string | null) => {
    if (text !== null) tools.rename(id, text);
    setRenaming(null);
    const endedByKey = endedByKeyRef.current;
    endedByKeyRef.current = false;
    requestAnimationFrame(() => {
      const row = rowOf(id);
      if (endedByKey) row?.focus();
      const title = row?.querySelector(`.${s.title}`);
      if (text !== null && title && hasMotion(title))
        title.animate?.([{ scale: 1.18 }, { scale: 1 }], POP);
    });
  };
  // The name is kept before a press does anything else: a stroke ends when the layers change.
  useEffect(() => {
    if (!renaming) return;
    const leave = ({ target }: PointerEvent) => {
      const field = document.activeElement;
      if (field instanceof HTMLInputElement && field !== target) field.blur();
    };
    window.addEventListener("pointerdown", leave, true);
    return () => window.removeEventListener("pointerdown", leave, true);
  }, [renaming]);
  const remove = (id: string) => {
    setPointedId(null);
    withViewTransition(() => tools.remove(id), { parts: [rowOf(id)?.closest("li")] });
    listRef.current?.querySelector<HTMLElement>("[data-picture]")?.focus();
  };
  const contextMenu = useContextMenu<string>();
  const contextIndex = shown.findIndex(({ id }) => id === contextMenu.at?.target);
  const contextGone = contextMenu.at !== null && contextIndex < 0;
  useEffect(() => {
    if (contextGone) contextMenu.close();
  }, [contextGone]);

  /** The same behind the dots of the chosen one and a right click, which chooses it. */
  const actionsOf = (layer: Layer, index: number) => (
    <>
      {layer.kind === "area" ? (
        <MenuItem onSelect={onOpenFilters}>{t("Open its filters")}</MenuItem>
      ) : (
        <MenuItem disabled={tools.isFull} onSelect={() => tools.duplicate(layer.id)}>
          {t("Duplicate")}
        </MenuItem>
      )}
      {/* Once the menu has closed, as it would take the focus. */}
      <MenuItem onSelect={() => window.setTimeout(() => setRenaming(layer.id))}>
        {t("Rename")}
      </MenuItem>
      <MenuItem onSelect={() => tools.change(layer.id, { hidden: !layer.hidden })}>
        {layer.hidden ? t("Show") : t("Hide")}
      </MenuItem>
      {layer.kind === "area" ? null : (
        <MenuItem onSelect={() => tools.setAbove(!layer.above)}>
          {layer.above ? t("Put below the filters") : t("Put above the filters")}
        </MenuItem>
      )}
      <MenuSeparator />
      <MenuItem disabled={index === 0} onSelect={() => move(index, index - 1)}>
        {t("Move up")}
      </MenuItem>
      <MenuItem disabled={index === shown.length - 1} onSelect={() => move(index, index + 1)}>
        {t("Move down")}
      </MenuItem>
      <MenuSeparator />
      <MenuItem danger onSelect={() => remove(layer.id)}>
        {t("Remove")}
      </MenuItem>
    </>
  );

  const filtersOf = active?.kind === "area" ? layerName(active, layers) : t("the picture");
  return (
    <div ref={listRef} className={s.panel}>
      <Heading>{t("Layers")}</Heading>
      <ol ref={sortable.listRef} className={s.list} aria-label={t("Layers, from the top")}>
        {shown.map((layer, index) => {
          const name = layerName(layer, layers);
          const chosen = layer.id === active?.id;
          return (
            <li
              key={layer.id}
              ref={enter}
              onPointerEnter={(event) => {
                if (event.pointerType === "mouse") setPointedId(layer.id);
              }}
              onPointerLeave={() => setPointedId(null)}
              className={cx(sortable.itemClassName, s.row)}
              data-chosen={chosen}
              data-off={layer.hidden}
              onContextMenu={(event) => {
                if (!event.currentTarget.contains(event.target as Node)) return;
                contextMenu.open(event, layer.id);
                if (event.isDefaultPrevented()) tools.choose(layer.id);
              }}
            >
              {renaming === layer.id ? (
                <TextField
                  className={s.rename}
                  label={t("Name of {name}", { name })}
                  defaultValue={name}
                  maxLength={MOST_NAME}
                  ref={focusAll}
                  // Its automatic name changes with the others, so it is not kept as its own.
                  onBlur={({ target }) =>
                    rename(layer.id, target.value === name ? null : target.value)
                  }
                  onKeyDown={(event) => {
                    if (event.nativeEvent.isComposing) return;
                    if (event.key !== "Enter" && event.key !== "Escape") return;
                    endedByKeyRef.current = true;
                    if (event.key === "Escape") {
                      event.stopPropagation();
                      event.currentTarget.value = name;
                    }
                    event.currentTarget.blur();
                  }}
                />
              ) : (
                <div className={s.handle} {...sortable.handleProps(index)}>
                  <SortGrip />
                  <button
                    type="button"
                    data-layer={layer.id}
                    className={s.name}
                    onDoubleClick={() => setRenaming(layer.id)}
                    aria-pressed={chosen}
                    aria-label={name}
                    onClick={() => tools.choose(layer.id)}
                    onKeyDown={(event) => {
                      if (event.key === "F2") setRenaming(layer.id);
                      const to = index + (event.key === "ArrowUp" ? -1 : 1);
                      if (!event.altKey || !/^Arrow(Up|Down)$/.test(event.key) || !shown[to])
                        return;
                      event.preventDefault();
                      move(index, to);
                    }}
                  >
                    <Thumb layer={layer} picture={picture} />
                    <span className={s.title}>{name}</span>
                    {layer.kind === "area" ? (
                      <span className={s.filters}>{namesOf(chain, layer.id)}</span>
                    ) : layer.above || (tools.frame !== null && layer.frame === undefined) ? (
                      <span className={s.filters}>
                        {[
                          tools.frame !== null && layer.frame === undefined ? t("Every frame") : "",
                          layer.above ? t("Above filters") : "",
                        ]
                          .filter(Boolean)
                          .join(", ")}
                      </span>
                    ) : null}
                  </button>
                </div>
              )}
              {chosen ? (
                <Menu
                  label={t("More actions for {name}", { name })}
                  trigger={
                    <IconButton icon="more" tip="" label={t("More actions for {name}", { name })} />
                  }
                >
                  {actionsOf(layer, index)}
                </Menu>
              ) : null}
              <IconButton
                icon={layer.hidden ? "eyeOff" : "eye"}
                tip=""
                label={layer.hidden ? t("Show {name}", { name }) : t("Hide {name}", { name })}
                onClick={() => tools.change(layer.id, { hidden: !layer.hidden })}
              />
              <IconButton
                icon="trash"
                tip=""
                data-danger
                label={t("Remove {name}", { name })}
                onClick={() => remove(layer.id)}
              />
            </li>
          );
        })}
      </ol>
      {contextMenu.at && contextIndex >= 0 ? (
        <ContextMenu
          at={contextMenu.at}
          onClose={contextMenu.close}
          label={t("{layerName} actions", { layerName: layerName(shown[contextIndex], layers) })}
        >
          {actionsOf(shown[contextIndex], contextIndex)}
        </ContextMenu>
      ) : null}
      <div className={s.row} data-chosen={!active}>
        <button
          type="button"
          data-picture
          className={s.name}
          aria-pressed={!active}
          aria-label={t("Picture")}
          onClick={() => tools.choose(null)}
        >
          <Thumb picture={picture} />
          <span className={s.title}>{t("Picture")}</span>
          <span className={s.filters}>{namesOf(chain, undefined)}</span>
        </button>
      </div>
      {active ? (
        <Field label={t("Opacity")}>
          <RangeControl
            label={t("Opacity")}
            value={Math.round((active.opacity ?? 1) * 100)}
            min={0}
            max={100}
            onChange={(opacity) => tools.change(active.id, { opacity: opacity / 100 })}
          />
        </Field>
      ) : null}
      {active && active.kind !== "area" ? (
        <>
          <Field label={t("Blend")} hint={t("How the layer mixes with what lies below it.")}>
            <Select
              label={t("Blend")}
              value={active.blend ?? "normal"}
              options={[
                { value: "normal", label: t("Normal") },
                ...Object.entries(BLENDS).map(([value, label]) => ({ value, label })),
              ]}
              onChange={(value) => tools.setBlend(value === "normal" ? null : (value as Blend))}
            />
          </Field>
          <Field
            label={t("Above the filters")}
            hint={t("Draws the layer on the result, so that text and lines stay sharp.")}
          >
            <Switch
              label={t("Above the filters")}
              checked={Boolean(active.above)}
              onChange={tools.setAbove}
            />
          </Field>
          {tools.frame === null ? null : (
            <Field label={t("On every frame")}>
              <Switch
                label={t("On every frame")}
                checked={active.frame === undefined}
                onChange={tools.setEveryFrame}
              />
            </Field>
          )}
        </>
      ) : null}
      <div className={s.adds}>
        <Button variant="solid" onClick={onOpenFilters}>
          {areaId ? t("Filters of {filtersOf}", { filtersOf }) : t("Filters of the picture")}
        </Button>
        <Button disabled={tools.isFull} onClick={tools.addPaint}>
          {t("Add paint")}
        </Button>
        <Button disabled={tools.isFull} onClick={() => tools.addText()}>
          {t("Add text")}
        </Button>
        <Button disabled={tools.isFull} onClick={() => fileRef.current?.click()}>
          {t("Add picture")}
        </Button>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          hidden
          aria-label={t("Picture to add as a layer")}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) onAddPicture(file);
          }}
        />
      </div>
      {layers.some(({ kind }) => kind === "area") ? null : (
        <p className={s.note}>
          {t(
            "The filter brush, among the tools on the picture, paints an area with filters of its own.",
          )}
        </p>
      )}
    </div>
  );
};
