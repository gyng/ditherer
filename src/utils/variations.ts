import { seeded } from "./brushes";
import { snapToRange } from "./autoViz";
export type Knob = { key: string; value: number; range: number[]; step: number };
export const compareValues = ({ range, step }: Knob) =>
  Array.from(
    new Set(
      Array.from({ length: 9 }, (_, i) =>
        snapToRange(range[0] + ((range[1] - range[0]) * i) / 8, range, step),
      ),
    ),
  );
export function vary(knobs: Knob[], seed: number, strength: number, locked: Set<string>) {
  const random = seeded(seed);
  return Array.from({ length: 8 }, () => {
    const result: Record<string, number> = {};
    for (const { key, value, range, step } of knobs) {
      const radius = Math.max(step, ((range[1] - range[0]) * strength) / 100);
      const left = Math.min(value - range[0], radius);
      const delta = random() * (left + Math.min(range[1] - value, radius)) - left;
      if (!locked.has(key)) result[key] = snapToRange(value + delta, range, step);
    }
    return result;
  });
}
