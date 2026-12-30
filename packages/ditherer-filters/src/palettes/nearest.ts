import { RANGE } from "../constants/controlTypes";
import type { PaletteColor, PaletteDefinition } from "./types";

const optionTypes = {
  levels: {
    type: RANGE,
    range: [1, 256],
    default: 2,
    desc: "How many evenly spaced brightness levels each RGB channel can use. Lower values posterize harder; 256 keeps the original channel precision.",
  },
};

const defaults = {
  levels: optionTypes.levels.default,
};

// Scratch buffer reused across getColor calls — avoids per-pixel allocations.
// Safe because all callers consume the return value immediately.
const _out: PaletteColor = [0, 0, 0, 0];

// Keep the numerator integral through the last division so a half-step
// (e.g. the middle of a 51-level palette) always rounds to the upper byte.
// Incoming diffusion error can put a channel outside the available inks.
export function nearestByte(value: number, steps: number) {
  if (value <= 0 || steps <= 0) return 0;
  if (value >= 255) return 255;
  return Math.round((Math.round((value * steps) / 255) * 255) / steps);
}

// See nearestByte. Integer division avoids a rounded reciprocal moving a
// midpoint down on Metal. Callers supply an integer rank and at least one step.
export const LEVEL_BYTE_WGSL = `
fn levelByte(rank:vec3f,steps:f32)->vec3f{
 let n=u32(steps);
 return vec3f((vec3u(rank)*255u+n/2u)/n)/255.0;
}`;

// Gets nearest color
const getColor = (color: number[], options = defaults): number[] => {
  if (options.levels >= 256) {
    return color;
  }
  const steps = options.levels - 1;
  _out[0] = nearestByte(color[0], steps);
  _out[1] = nearestByte(color[1], steps);
  _out[2] = nearestByte(color[2], steps);
  _out[3] = color[3];
  return _out;
};

const nearest: PaletteDefinition<typeof defaults> = {
  name: "nearest",
  getColor,
  options: defaults,
  optionTypes,
  defaults,
};

export default nearest;
