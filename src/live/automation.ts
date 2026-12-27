import type { Pad } from "./looks";
import type { Driver, signalsAt } from "./show";

export const shapes = ["sine", "triangle", "saw", "square"] as const;
export type Oscillator = {
  shape: (typeof shapes)[number];
  beats: number;
  phase: number;
  depth: number;
};
export function oscillate(o: Oscillator, beats: number) {
  const t = (beats / o.beats + o.phase) % 1;
  const wave =
    o.shape === "triangle"
      ? 1 - Math.abs(2 * t - 1)
      : o.shape === "saw"
        ? t
        : o.shape === "square"
          ? Number(t < 0.5)
          : (1 - Math.cos(2 * Math.PI * t)) / 2;
  return o.depth * wave;
}

export type Choice = Pad | { action: "pad"; pad: number };
export type Rotation = {
  pool: Choice[];
  every: number;
  driver: Driver;
  nextBar: number;
  cursor: number;
};
export function nextChoice(rotation: Rotation, pads: (Pad | null)[], current: (p: Pad) => boolean) {
  for (let i = 0; i < rotation.pool.length; i++) {
    const index = (rotation.cursor + i) % rotation.pool.length;
    const choice = rotation.pool[index];
    const item = choice.action === "pad" ? pads[choice.pad - 1] : choice;
    if (item && !current(item)) return { index, choice, item };
  }
  return null;
}

type Energy = {
  bar: number;
  level: number;
  bass: number;
  mid: number;
  treble: number;
  peak: number;
  samples: number;
};
export function sampleEnergy(
  history: Energy[],
  bar: number,
  signals: ReturnType<typeof signalsAt>,
) {
  const last = history[history.length - 1];
  const same = last?.bar === bar;
  const samples = same ? last.samples + 1 : 1;
  const mean = (key: "level" | "bass" | "mid" | "treble") => {
    const value = signals[key].value;
    return same ? last[key] + (value - last[key]) / samples : value;
  };
  return [
    ...(same ? history.slice(0, -1) : history.slice(-3)),
    {
      bar,
      samples,
      level: mean("level"),
      bass: mean("bass"),
      mid: mean("mid"),
      treble: mean("treble"),
      peak: Math.max(same ? last.peak : 0, signals.level.value),
    },
  ];
}
