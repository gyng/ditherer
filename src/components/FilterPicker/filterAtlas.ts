import type { ATLAS, AtlasTile } from "components/ChainList/lookAtlas";
import atlas from "./filterAtlas.json";

export const FILTER_ATLAS: typeof ATLAS = {
  columns: atlas.columns,
  rows: atlas.rows,
  url: `${import.meta.env.BASE_URL}looks/filters.webp?${atlas.version}`,
};

const places = new Map(atlas.filters.map((name, index) => [name, index]));

/** The ready-made picture of a filter with its default settings, from `npm run looks`. */
export const filterTile = (name: string): AtlasTile | null => {
  const place = places.get(name);
  return place === undefined
    ? null
    : { column: place % atlas.columns, row: Math.floor(place / atlas.columns), frames: 1 };
};
