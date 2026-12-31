import { t } from "@src/i18n";
import { useEffect, useState } from "react";
import { createPalette, PALETTE, THEMES, user } from "@gyng/ditherer-filters";
import { Button, IconButton, Select, type SelectOption, TextField } from "@src/ui";
import type { PaletteValue } from "@src/ui/controls/types";
import { applyPaletteColors, SAVED_PALETTE_PREFIX } from "@src/ui/controls/paletteHelpers";
import { MAX_BYTES } from "@src/live/media";
import { useCalmFilter } from "context/useFilter";
import type { ChainEditor } from "components/ChainList/useChainEditor";
import type { LayerTools } from "components/LayerTools/useLayerTools";
import { downloadBlob } from "components/SaveAs/helpers";
import { readProjectLibrary, changeLibrary } from "utils/drawings";
import { readItem, type ProjectItem } from "utils/projectLibrary";
import s from "./Drawings.module.css";

const labels = {
  filters: "Filters",
  look: "Look",
  palette: "Palette",
  brush: "Brush",
  live: "Live set",
};
function savedOption(item: ProjectItem) {
  return { label: item.name, value: item.kind + ":" + item.name, item, named: true };
}

type Source = SelectOption & { item?: ProjectItem };

export function ProjectLibrary({
  projectKey,
  editor,
  tools,
  onUse,
  showActive,
}: {
  projectKey: string;
  editor: ChainEditor;
  tools: LayerTools;
  onUse: (layers: boolean) => void;
  showActive: boolean;
}) {
  const { actions } = useCalmFilter();
  const [items, setItems] = useState<ProjectItem[] | null>(null);
  const [error, setError] = useState("");
  const [choice, choose] = useState("filters");
  const [name, setName] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  useEffect(() => {
    void readProjectLibrary(projectKey).then(setItems, () =>
      setError("Could not open this library."),
    );
  }, [projectKey]);
  const palettes = Object.keys(THEMES).filter((key) => key.startsWith(SAVED_PALETTE_PREFIX));
  const options: { label: string; options: Source[] }[] = [
    {
      label: t("From this picture"),
      options: [
        { label: t("Current filters"), value: "filters", disabled: showActive || editor.isEmpty },
      ],
    },
    {
      label: t("Saved looks"),
      options: editor.savedChains.map(({ name, stateJson }) =>
        savedOption({ kind: "look", name, json: stateJson }),
      ),
    },
    {
      label: t("Saved palettes"),
      options: palettes.map((key) =>
        savedOption({
          kind: "palette",
          name: key.slice(SAVED_PALETTE_PREFIX.length),
          colors: THEMES[key],
        }),
      ),
    },
    {
      label: t("Saved brushes"),
      options: tools.brushes.map((brush, i) =>
        savedOption({
          kind: "brush",
          brush,
          name: brush.tip + " · " + (brush.size * 100).toFixed(1) + "% (" + (i + 1) + ")",
        }),
      ),
    },
    { label: t("From a file"), options: [{ label: t("Live set"), value: "live" }] },
  ].filter((group) => group.options.length);
  const sources = options.flatMap((group) => group.options);
  const selected = sources.find((source) => source.value === choice);
  const capture = async (): Promise<ProjectItem> => {
    const title = name.trim();
    if (choice === "filters")
      return {
        name: title,
        kind: "filters",
        json: editor.exportLook(),
      };
    if (choice === "live") {
      if (!file || file.size > MAX_BYTES * 1.4)
        throw new Error("Choose a Live set with up to 64 MiB of media.");
      return { name: title, kind: "live", json: await file.text() };
    }
    if (!selected?.item) throw new Error("Choose a saved item.");
    return { ...selected.item, name: title };
  };
  const canAdd =
    items && !busy && name.trim() && selected && !selected.disabled && (choice !== "live" || file);
  const change = async (remove?: ProjectItem) => {
    setBusy(true);
    setError("");
    try {
      const add = remove ? null : await readItem(await capture());
      setItems(
        await changeLibrary(projectKey, (current) => {
          if (!add) return current.filter((item) => item.name !== remove?.name);
          if (current.some((item) => item.name === add.name))
            throw new Error("Choose a different item name.");
          return [...current, add];
        }),
      );
      if (add) {
        setName("");
        choose("filters");
        setFile(null);
      }
      setRemoving(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save this item.");
    } finally {
      setBusy(false);
    }
  };
  const useItem = (item: ProjectItem) => {
    if (item.kind === "live") {
      downloadBlob(
        new Blob([item.json], { type: "application/json" }),
        item.name + ".ditherer-live",
      );
      return;
    }
    if (item.kind === "brush") {
      tools.setTool("brush");
      tools.takeBrush(item.brush);
    } else if (item.kind === "palette") {
      if (editor.activeEntry?.filter.optionTypes?.palette?.type !== PALETTE) {
        setError("Select a filter with a palette first.");
        return;
      }
      const palette = editor.activeEntry.filter.options?.palette as PaletteValue | undefined;
      if (palette?.name === user.name)
        applyPaletteColors(
          actions.setFilterPaletteOption,
          palette.options?.archivedTheme,
          item.colors,
        );
      else actions.setFilterOption("palette", createPalette(item.colors));
    } else actions.importState(item.json, "saved look");
    onUse(item.kind === "brush");
  };
  return (
    <section className={s.library} aria-label={t("Project library")}>
      <h3 className={s.group}>{t("Project library")}</h3>
      <p className={s.note}>
        {t(
          "Add filters, saved looks, palettes, brushes or a Live set to share across pictures and include in the project file.",
        )}
      </p>
      <Select
        label={t("Add from")}
        disabled={busy}
        value={choice}
        options={options}
        onChange={(next) => {
          choose(next);
          setError("");
          setFile(null);
          setName(sources.find((source) => source.value === next)?.item?.name ?? "");
        }}
      />
      {choice === "live" && (
        <>
          <p className={s.note}>
            {t("Choose a self-contained set. Download it here to load it in Live.")}
          </p>
          <input
            type="file"
            disabled={busy}
            aria-label={t("Live set file")}
            accept=".ditherer-live,application/json"
            onChange={(event) => {
              const next = event.target.files?.[0] ?? null;
              setFile(next);
              setName(next?.name.replace(/\.(ditherer-live|json)$/i, "") ?? "");
            }}
          />
        </>
      )}
      {showActive && <p className={s.note}>{t("End the show to save or apply filters.")}</p>}
      <form
        className={s.save}
        onSubmit={(event) => {
          event.preventDefault();
          if (canAdd) void change();
        }}
      >
        <TextField
          label={t("Item name")}
          placeholder={t("Item name")}
          disabled={busy}
          maxLength={200}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <Button type="submit" variant="outline" disabled={!canAdd}>
          {t("Add to project")}
        </Button>
      </form>
      {error && <p role="alert">{error}</p>}
      {items?.map((item) => (
        <div key={item.name} className={s.libraryRow}>
          <span>
            {item.name}
            <small>{labels[item.kind]}</small>
          </span>
          {removing === item.name ? (
            <>
              <Button onClick={() => setRemoving(null)}>{t("Cancel")}</Button>
              <Button disabled={busy} onClick={() => void change(item)}>
                {t("Remove")}
              </Button>
            </>
          ) : (
            <>
              <Button
                disabled={showActive && item.kind !== "live"}
                aria-label={
                  item.kind === "live"
                    ? t("Download {name}", { name: item.name })
                    : t("Use {name}", { name: item.name })
                }
                onClick={() => useItem(item)}
              >
                {item.kind === "live" ? t("Download") : t("Use")}
              </Button>
              <IconButton
                label={t("Remove {name}", { name: item.name })}
                icon="close"
                onClick={() => setRemoving(item.name)}
              />
            </>
          )}
        </div>
      ))}
    </section>
  );
}
