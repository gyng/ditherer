import { ENUM, RANGE } from "../constants/controlTypes";
import type { FilterOptionValues } from "../filters/types";

export const damageOptions = {
  newDamage: {
    type: ENUM,
    label: "New damage",
    options: [
      {
        name: "Every video frame",
        value: "frame",
        desc: "Match the video. On a still, follow the animation.",
      },
      {
        name: "At a set rate",
        value: "rate",
        desc: "Choose how often the damage changes as the picture moves.",
      },
      {
        name: "Every redraw",
        value: "redraw",
        desc: "Change each time the picture is drawn, even on the same video frame.",
      },
    ],
    default: "frame",
    desc: "When to change the damage",
    visibleWhen: (options: FilterOptionValues) => !options.hold,
  },
  rate: {
    type: RANGE,
    label: "Rate",
    range: [1, 60],
    step: 1,
    default: 12,
    rate: true,
    desc: "New patterns per second (fps)",
    visibleWhen: (options: FilterOptionValues) => !options.hold && timedDamage(options),
  },
};

export const damageDefaults = {
  newDamage: damageOptions.newDamage.default,
  rate: damageOptions.rate.default,
};

export const mulberry32 = (seed: number) => {
  let state = seed | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
};

export function timedDamage(options: FilterOptionValues) {
  return options.newDamage === "rate" || options.newDamage === "cumulative";
}

export function damageTick(options: FilterOptionValues) {
  if (options.hold) return 0;
  if (timedDamage(options)) {
    const rate = Math.min(60, Math.max(1, Number(options.rate) || damageDefaults.rate));
    const time = Number(options._playbackTime ?? options._mediaTime ?? performance.now() / 1000);
    // Export slots are rounded to microseconds, including 83333 us at 12 fps.
    return Math.floor((time + 0.0000005) * rate);
  }
  if (options.newDamage !== "redraw" && typeof options._mediaTime === "number") {
    // The player and demuxer can round the same timestamp to adjacent microseconds.
    return Math.round(options._mediaTime * 10000);
  }
  return Number(options._frameIndex ?? 0);
}

export function damageRandom(options: FilterOptionValues, tick = damageTick(options)) {
  const seed = Math.imul(tick, 7919) + 31337;
  return mulberry32(seed ^ Math.imul(Number(options._chainIndex ?? 0), 0x9e3779b9));
}
