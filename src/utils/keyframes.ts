import type { FilterDefinition, FilterMix, FilterOptionValues } from "@gyng/ditherer-filters";
import { isLiveVideo } from "utils/liveVideo";

/** A setting's value at a time in the video, in seconds. */
export type Keyframe = { t: number; v: number };
/** By the name of the setting, each in the order of time. */
export type Keyframes = Record<string, Keyframe[]>;

/** The strength is not a setting of the filter itself, so no filter can have one by this name. */
export const STRENGTH = "@strength";

/**
 * Filters multiply all the time so far by these. A change over time would move
 * what already happened, and make the picture jump or run backwards.
 */
export const canAnimate = (name: string) => !/speed$|^frequency$/i.test(name);

/** Null without a video, or for a live one, which has no place in time to go back to. */
export const videoTimeOf = ({
  video,
  time,
}: {
  video: HTMLVideoElement | null;
  time: number | null;
}) => (video && !isLiveVideo(video) ? time : null);

/** Closer together than this is the same place. It is less than a frame. */
const SAME = 0.015;
const MOST_KEYS = 200;

const isNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

const byTime = (a: Keyframe, b: Keyframe) => a.t - b.t;
const round = (value: number, digits: number) => Number(value.toPrecision(digits));

export const isAt = (key: Keyframe, time: number) => Math.abs(key.t - time) < SAME;

/** Moves evenly from one to the next, and holds still before the first and after the last. */
export const valueAt = (keys: Keyframe[], time: number, step?: number): number => {
  const next = keys.findIndex((key) => key.t > time);
  if (next === 0) return keys[0].v;
  if (next < 0) return keys[keys.length - 1].v;
  const from = keys[next - 1];
  const to = keys[next];
  const value = from.v + ((to.v - from.v) * (time - from.t)) / (to.t - from.t);
  // Some settings only take whole steps, such as a number of colors.
  return step ? round(from.v + Math.round((value - from.v) / step) * step, 12) : value;
};

export const setKey = (keys: Keyframe[], time: number, value: number): Keyframe[] =>
  [
    ...keys.filter((key) => !isAt(key, time)),
    ...[{ t: Number(Math.max(0, time).toFixed(3)), v: round(value, 6) }],
  ].sort(byTime);

export const removeKey = (keys: Keyframe[], time: number) => keys.filter((key) => !isAt(key, time));

/** Null once nothing is left, as an empty list would still count as animated. */
export const withKeys = (
  all: Keyframes | undefined,
  name: string,
  keys: Keyframe[],
): Keyframes | null => {
  const next = { ...all, [name]: keys };
  if (keys.length === 0) delete next[name];
  return Object.keys(next).length > 0 ? next : null;
};

/** Every time that has a key, for any of the settings. */
export const keyTimes = (all: Keyframes): number[] =>
  Object.values(all)
    .flat()
    .sort(byTime)
    .map((key) => key.t)
    .filter((time, index, times) => index === 0 || time - times[index - 1] >= SAME);

/** Moves what is at a time, or takes it away with null. */
export const moveKeys = (all: Keyframes, from: number, to: number | null): Keyframes | null =>
  Object.entries(all).reduce<Keyframes | null>((next, [name, keys]) => {
    const key = keys.find((candidate) => isAt(candidate, from));
    const rest = key ? removeKey(keys, from) : keys;
    return withKeys(next ?? {}, name, key && to !== null ? setKey(rest, to, key.v) : rest);
  }, null);

/** Null for ones that cannot be read, or that are for settings the filter does not have. */
export const validKeyframes = (value: unknown, filter: FilterDefinition): Keyframes | null => {
  if (typeof value !== "object" || value === null) return null;
  const all: Keyframes = {};
  for (const [name, keys] of Object.entries(value)) {
    if (!Array.isArray(keys) || !canAnimate(name)) continue;
    const range =
      name === STRENGTH ? [0, 1] : (filter.optionTypes?.[name] as { range?: number[] })?.range;
    if (!range) continue;
    const valid = keys
      .filter((key) => isNumber(key?.t) && key.t >= 0 && isNumber(key.v))
      .slice(0, MOST_KEYS)
      .map(({ t, v }: Keyframe) => ({ t, v }))
      .sort(byTime);
    if (valid.length > 0) all[name] = valid;
  }
  return Object.keys(all).length > 0 ? all : null;
};

type Animated = { filter: FilterDefinition; keys?: Keyframes; mix?: FilterMix };

/** A filter's settings at a time in the video. */
export const optionsAt = (
  { filter, keys }: Animated,
  time: number | null,
): FilterOptionValues | undefined => {
  if (!keys || time === null) return filter.options;
  const options = { ...filter.options };
  for (const [name, frames] of Object.entries(keys)) {
    if (name === STRENGTH) continue;
    const { step } = (filter.optionTypes?.[name] ?? {}) as { step?: number };
    options[name] = valueAt(frames, time, step ?? 1);
  }
  return options;
};

export const mixAt = ({ keys, mix }: Animated, time: number | null): FilterMix | undefined => {
  const strength = keys?.[STRENGTH];
  return strength && time !== null ? { ...mix, strength: valueAt(strength, time) } : mix;
};
