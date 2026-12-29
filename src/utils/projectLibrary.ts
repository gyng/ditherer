import { assertProject } from "context/shareStateTypes";
import { readBrush, type SavedBrush } from "components/LayerTools/savedBrushes";
import { unpack } from "@src/live/sets";

export type ProjectItem = { name: string } & (
  | { kind: "filters" | "look"; json: string }
  | { kind: "palette"; colors: number[][] }
  | { kind: "brush"; brush: SavedBrush }
  | { kind: "live"; json: string }
);

const invalid = () => new Error("This project library contains an invalid item.");
export async function readItem(raw: unknown): Promise<ProjectItem> {
  if (!raw || typeof raw !== "object") throw invalid();
  const { name, kind, json, colors, brush } = raw as Record<string, unknown>;
  if (typeof name !== "string" || !name.trim() || name.length > 200) throw invalid();
  if (
    kind === "palette" &&
    Array.isArray(colors) &&
    colors.length &&
    colors.length <= 65536 &&
    colors.every(
      (c) =>
        Array.isArray(c) &&
        (c.length === 3 || c.length === 4) &&
        c.every((v) => typeof v === "number" && v >= 0 && v <= 255),
    )
  )
    return { kind, name, colors };
  if (kind === "brush") {
    const valid = readBrush(brush);
    if (valid) return { kind, name, brush: valid };
  }
  if (typeof json === "string") {
    if (kind === "live") {
      await unpack(new Blob([json]));
      return { kind, name, json };
    }
    if (kind === "filters" || kind === "look") {
      assertProject(json);
      const data = JSON.parse(json);
      if ("y" in data || "p" in data || "an" in data) throw invalid();
      return { kind, name, json };
    }
  }
  throw invalid();
}

export async function readLibrary(raw: unknown): Promise<ProjectItem[]> {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) throw invalid();
  const items: ProjectItem[] = [];
  const names = new Set<string>();
  for (const value of raw) {
    const item = await readItem(value);
    if (names.has(item.name)) throw invalid();
    names.add(item.name);
    items.push(item);
  }
  return items;
}
