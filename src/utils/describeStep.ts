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
  if (nameOf(from) === "None") return `Add ${name}`;
  if (nameOf(from) !== name) return `${name} in place of ${nameOf(from)}`;
  if (from.e !== to.e) return `${name} ${to.e === false ? "off" : "on"}`;
  const [old, now] = [from.o ?? {}, to.o ?? {}];
  const keys = [...new Set([...Object.keys(old), ...Object.keys(now)])];
  const changed = keys.filter((key) => !same(old[key], now[key]));
  if (changed.length === 1) return `${name}: ${words(changed[0]).toLowerCase()}`;
  if (changed.length > 1) return `${name}: settings`;
  if (Boolean(validMix(from.x)?.linearLight) !== Boolean(validMix(to.x)?.linearLight))
    return `${name}: linear light`;
  if (!same(from.x, to.x)) return `${name}: strength or mask`;
  if (!same(from.k, to.k)) return `${name}: keyframes`;
  if (from.s !== to.s) return `${name}: resolution`;
  if (!same(from.b, to.b)) return "Branch";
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
      ? `${nameOf(added[0])} in place of ${nameOf(removed[0])}`
      : `${added.length} new filter${added.length === 1 ? "" : "s"}`;
  if (added.length > 0)
    return added.length === 1 ? `Add ${nameOf(added[0])}` : `Add ${added.length} filters`;
  if (removed.length > 0)
    return removed.length === 1
      ? `Remove ${nameOf(removed[0])}`
      : `Remove ${removed.length} filters`;
  if (!same([...before.keys()], [...after.keys()])) return "Reorder filters";
  const changes = to.flatMap((entry) => {
    const old = before.get(entry.i);
    return (old && describeEntry(old, entry)) || [];
  });
  return new Set(changes).size > 1 ? "Change several filters" : (changes[0] ?? null);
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
      return STROKES[strokes[0].kind] ?? "Paint";
    return `Add ${layerName(added, to)}`;
  }
  if (removed.length > 0)
    return removed.length === 1
      ? `Remove ${layerName(removed[0], from)}`
      : `Remove ${removed.length} layers`;
  if (!same([...before.keys()], [...after.keys()])) return "Reorder layers";
  for (const layer of to) {
    const old = before.get(layer.id);
    if (!old || same(old, layer)) continue;
    const [was, is] = [strokesOf(old), strokesOf(layer)];
    if (is.length > was.length) return STROKES[is[is.length - 1].kind] ?? "Paint";
    const name = layerName(layer, to);
    if (is.length < was.length) return `Clear ${name}`;
    if (old.name !== layer.name) return `Rename ${layerName(old, from)}`;
    if (old.hidden !== layer.hidden) return `${layer.hidden ? "Hide" : "Show"} ${name}`;
    if (old.x !== layer.x || old.y !== layer.y) return `Move ${name}`;
    return `Change ${name}`;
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
  if (before === null) return "Start";
  const [from, to] = [parse(before), parse(after)];
  if (from.picture !== to.picture)
    return to.picture?.startsWith("gamut-") ? "Map wide gamut to sRGB" : "Crop or resize";
  const chain = describeChain(from.chain ?? [], to.chain ?? []);
  const layers = describeLayers((from.y ?? []) as Layer[], (to.y ?? []) as Layer[]);
  // An area comes with its filter, and a layer that goes takes its filters along.
  if (layers) return layers;
  if (chain) return chain;
  if (!same(from.an, to.an)) return "Animation frames";
  if (!same(from.av, to.av)) return "Mixer";
  if (from.g !== to.g) return `Grayscale ${to.g ? "on" : "off"}`;
  return "Change settings";
};
