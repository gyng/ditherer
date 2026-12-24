import atlas from "./lookAtlas.json";
import { getPresetSignature, type PresetFilterEntry } from "./presets";

/** A short name for what a chain does, so a changed chain never shows an old picture. */
export const lookKey = (filters: PresetFilterEntry[]) => {
  // FNV-1a, twice with different seeds: there is no secret here, only a file to look up.
  const signature = getPresetSignature(filters);
  return [0x811c9dc5, 0x01000193]
    .map((seed) => {
      let hash = seed;
      for (let i = 0; i < signature.length; i += 1)
        hash = Math.imul(hash ^ signature.charCodeAt(i), 0x01000193);
      return (hash >>> 0).toString(36);
    })
    .join("");
};

export type AtlasTile = { column: number; row: number; frames: number };

export const ATLAS = {
  columns: atlas.columns,
  rows: atlas.rows,
  url: `${import.meta.env.BASE_URL}looks/atlas.webp?${atlas.version}`,
};

/**
 * The ready-made picture of a chain, from `npm run looks`. Several frames mean that
 * the chain works on motion, so a still picture would not show what it does.
 */
export const atlasTile = (filters: PresetFilterEntry[]): AtlasTile | null => {
  const tile = (atlas.looks as Record<string, number[] | undefined>)[lookKey(filters)];
  return tile ? { column: tile[0], row: tile[1], frames: tile[2] } : null;
};
