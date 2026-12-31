import { plural, t } from "@src/i18n";
import { savedStepName } from "./filterIds";
import { validMix } from "@gyng/ditherer-filters";
import type { SerializedChainEntry, ShareStateV2 } from "context/shareStateTypes";
import { layerName, type Layer, type Stroke } from "./layers";

type Step = Partial<ShareStateV2> & { picture?: string };

const STROKES: Record<string, string> = {
  brush: "Brush stroke",
  pencil: "Pencil",
  eraser: "Eraser",
  line: "Line",
  box: "Box",
  fill: "Fill",
  sticker: "Sticker",
  frame: "Frame",
  smudge: "Smudge",
  cut: "Cut out",
  stamp: "Put down",
};
const nameOf = (entry: SerializedChainEntry) => savedStepName(entry);
const same = (one: unknown, other: unknown) => JSON.stringify(one) === JSON.stringify(other);
/** "gridSize" as people read it. */
const words = (key: string) => {
  const text = key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
};

const describeEntry = (from: SerializedChainEntry, to: SerializedChainEntry) => {
  const name = nameOf(to);
  if (nameOf(from) === "None") return t("Add {name}", { name });
  if (nameOf(from) !== name)
    return t("{name} in place of {nameOf}", { name, nameOf: nameOf(from) });
  if (from.e !== to.e) return to.e === false ? t("{name} off", { name }) : t("{name} on", { name });
  const [old, now] = [from.o ?? {}, to.o ?? {}];
  const keys = [...new Set([...Object.keys(old), ...Object.keys(now)])];
  const changed = keys.filter((key) => !same(old[key], now[key]));
  if (changed.length === 1) return `${name}: ${words(changed[0]).toLowerCase()}`;
  if (changed.length > 1) return t("{name}: settings", { name });
  if (Boolean(validMix(from.x)?.linearLight) !== Boolean(validMix(to.x)?.linearLight))
    return t("{name}: linear light", { name });
  if (!same(from.x, to.x)) return t("{name}: strength or mask", { name });
  if (!same(from.k, to.k)) return t("{name}: keyframes", { name });
  if (from.s !== to.s) return t("{name}: resolution", { name });
  if (!same(from.b, to.b)) return t("Branch");
  return null;
};

const describeChain = (from: SerializedChainEntry[], to: SerializedChainEntry[]) => {
  const before = new Map(from.map((entry) => [entry.i, entry]));
  const after = new Map(to.map((entry) => [entry.i, entry]));
  const added = to.filter(({ i }) => !before.has(i));
  // An empty chain has a filter that does nothing.
  const removed = from.filter((entry) => !after.has(entry.i) && nameOf(entry) !== "None");
  if (added.length > 0 && removed.length > 0)
    return added.length === 1 && removed.length === 1
      ? t("{nameOf} in place of {nameOf2}", {
          nameOf: nameOf(added[0]),
          nameOf2: nameOf(removed[0]),
        })
      : plural(added.length, "{count} new filter", "{count} new filters");
  if (added.length > 0)
    return added.length === 1
      ? t("Add {nameOf}", { nameOf: nameOf(added[0]) })
      : t("Add {length} filters", { length: added.length });
  if (removed.length > 0)
    return removed.length === 1
      ? t("Remove {nameOf}", { nameOf: nameOf(removed[0]) })
      : t("Remove {length} filters", { length: removed.length });
  if (!same([...before.keys()], [...after.keys()])) return t("Reorder filters");
  const changes = to.flatMap((entry) => {
    const old = before.get(entry.i);
    return (old && describeEntry(old, entry)) || [];
  });
  return new Set(changes).size > 1 ? t("Change several filters") : (changes[0] ?? null);
};

const strokesOf = (layer: Layer): Stroke[] => ("strokes" in layer ? layer.strokes : []);

const describeLayers = (from: Layer[], to: Layer[]) => {
  const before = new Map(from.map((layer) => [layer.id, layer]));
  const after = new Map(to.map((layer) => [layer.id, layer]));
  const [added] = to.filter(({ id }) => !before.has(id));
  const removed = from.filter(({ id }) => !after.has(id));
  if (added) {
    // A first stroke makes its layer.
    const strokes = strokesOf(added);
    const isCopy = from.some((layer) =>
      strokesOf(layer).some((stroke) => same(stroke, strokes[0])),
    );
    if (added.kind === "paint" && strokes.length === 1 && !isCopy)
      return t(STROKES[strokes[0].kind] ?? "Paint");
    return t("Add {layerName}", { layerName: layerName(added, to) });
  }
  if (removed.length > 0)
    return removed.length === 1
      ? t("Remove {layerName}", { layerName: layerName(removed[0], from) })
      : t("Remove {length} layers", { length: removed.length });
  if (!same([...before.keys()], [...after.keys()])) return t("Reorder layers");
  for (const layer of to) {
    const old = before.get(layer.id);
    if (!old || same(old, layer)) continue;
    const [was, is] = [strokesOf(old), strokesOf(layer)];
    if (is.length > was.length) return t(STROKES[is[is.length - 1].kind] ?? "Paint");
    const name = layerName(layer, to);
    if (is.length < was.length) return t("Clear {name}", { name });
    if (old.name !== layer.name)
      return t("Rename {layerName}", { layerName: layerName(old, from) });
    if (old.hidden !== layer.hidden)
      return layer.hidden ? t("Hide {name}", { name }) : t("Show {name}", { name });
    if (old.x !== layer.x || old.y !== layer.y) return t("Move {name}", { name });
    return t("Change {name}", { name });
  }
  return null;
};

const parse = (json: string): Step => {
  try {
    return JSON.parse(json) as Step;
  } catch {
    return {};
  }
};

/** What was done between two undo steps, in a few words. */
export const describeStep = (before: string | null, after: string): string => {
  if (before === null) return t("Start");
  const [from, to] = [parse(before), parse(after)];
  if (from.picture !== to.picture)
    return to.picture?.startsWith("gamut-") ? t("Map wide gamut to sRGB") : t("Crop or resize");
  const chain = describeChain(from.chain ?? [], to.chain ?? []);
  const layers = describeLayers((from.y ?? []) as Layer[], (to.y ?? []) as Layer[]);
  // An area comes with its filter, and a layer that goes takes its filters along.
  if (layers) return layers;
  if (chain) return chain;
  if (!same(from.an, to.an)) return t("Animation frames");
  if (!same(from.av, to.av)) return t("Mixer");
  if (from.g !== to.g) return to.g ? t("Grayscale on") : t("Grayscale off");
  return t("Change settings");
};
