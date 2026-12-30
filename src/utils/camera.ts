import type { FilterDefinition, FilterOptionValues } from "@gyng/ditherer-filters";
import type { ChainEntry } from "reducers/filters";

/** At most so much of a setting goes by when the pointer crosses the picture. Angles are in degrees. */
const SWEEP = 180;
const TURN = 360;

/** The filter whose camera a drag turns: the selected one, or else the last one that is on and has one. */
export const cameraEntry = (chain: ChainEntry[], activeIndex: number) => {
  const has = (entry: ChainEntry | undefined) => !!(entry?.enabled && entry.filter.camera);
  const index = has(chain[activeIndex]) ? activeIndex : chain.map(has).lastIndexOf(true);
  return index < 0 ? null : { entry: chain[index], index };
};

/** The settings of a camera after a drag across so much of the picture, as shares of its size. */
export const turnCamera = (
  { camera, optionTypes = {} }: FilterDefinition,
  from: FilterOptionValues,
  across: number,
  down: number,
): Record<string, number> => {
  if (!camera) return {};
  const settings = [
    { by: across, setting: camera.across },
    { by: down, setting: camera.down },
  ];
  return Object.fromEntries(
    settings.map(({ by, setting: [name, sign] }) => {
      const type = optionTypes[name] as { range: number[]; step?: number; default?: number };
      const [low, high] = type.range;
      const { step = 1 } = type;
      const moved =
        Number(from[name] ?? type.default ?? low) + sign * by * Math.min(SWEEP, high - low);
      // All the way round starts again.
      const value =
        high - low === TURN
          ? moved - Math.floor((moved - low) / TURN) * TURN
          : Math.min(high, Math.max(low, moved));
      return [name, Number((low + Math.round((value - low) / step) * step).toFixed(4))];
    }),
  );
};
