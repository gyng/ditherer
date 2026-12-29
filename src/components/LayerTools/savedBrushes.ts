import { isTip } from "utils/brushes";
import type { Brush } from "./useLayerTools";

export type SavedBrush = Brush & { size: number };
export const MOST_BRUSHES = 12;
const KEY = "ditherer-brushes";

export const readBrushes = (): SavedBrush[] => {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    if (!Array.isArray(saved)) return [];
    return saved.slice(0, MOST_BRUSHES).flatMap((value) => readBrush(value) ?? []);
  } catch {
    return [];
  }
};
export const readBrush = (value: unknown): SavedBrush | null => {
  if (!value || typeof value !== "object") return null;
  const one = value as Partial<SavedBrush>;
  if (!isTip(one.tip)) return null;
  const share = (value: unknown, fallback: number, most = 1) =>
    typeof value === "number" && value >= 0 && value <= most ? value : fallback;
  return {
    tip: one.tip,
    size: Math.max(0.002, share(one.size, 0.02, 0.6)),
    opacity: share(one.opacity, 1),
    load: share(one.load, 0.6),
    mix: share(one.mix, 0.4),
    density: share(one.density, 0.5),
  };
};

export const storeBrushes = (brushes: SavedBrush[]) => {
  try {
    localStorage.setItem(KEY, JSON.stringify(brushes));
  } catch {
    // Without storage they last until the page closes.
  }
};
