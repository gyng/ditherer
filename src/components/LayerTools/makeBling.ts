import { SHAPES, type Finish, type Shape } from "utils/bling";
import type { Stroke } from "utils/layers";

/** Colors that go together, as in the sticker sheets of the time. */
const SETS = [
  ["#ff2fa0", "#ff8ad1", "#b44cff"],
  ["#22c7ff", "#8c6bff", "#ff6ad5"],
  ["#ffc531", "#ff5f6d", "#ff2fa0"],
  ["#2fe0a5", "#22c7ff", "#ffe14d"],
];

const pick = <T>(from: readonly T[]) => from[Math.floor(Math.random() * from.length)];
const between = (min: number, max: number) => min + Math.random() * (max - min);
const round = (value: number) => Math.round(value * 10_000) / 10_000;

/** A frame, stickers near the edges and small sparkles, so that the middle stays in view. */
export const makeBling = (): Stroke[] => {
  const colors = pick(SETS);
  const shapes = (Object.keys(SHAPES) as Shape[]).filter((shape) => shape !== "sparkle");
  const finish = (): { finish?: Finish } => (Math.random() < 0.75 ? { finish: "glitter" } : {});
  const [first] = colors;
  const frame: Stroke = {
    kind: "frame",
    color: first,
    size: 0.085,
    points: [0, 0],
    shape: pick(["heart", "star", "flower", "sparkle"] as const),
    finish: Math.random() < 0.25 ? "rainbow" : "glitter",
  };
  // One in each of these places, so that they do not pile up.
  const places = [
    [0.2, 0.2],
    [0.8, 0.2],
    [0.18, 0.52],
    [0.83, 0.5],
    [0.22, 0.82],
    [0.79, 0.81],
  ];
  const stickers = places.map(([x, y]): Stroke => ({
    kind: "sticker",
    color: pick(colors),
    size: round(between(0.13, 0.22)),
    points: [round(x + between(-0.03, 0.03)), round(y + between(-0.03, 0.03))],
    shape: pick(shapes),
    turn: round(between(-0.35, 0.35)),
    ...finish(),
  }));
  const sparkles = Array.from({ length: 9 }, (): Stroke => ({
    kind: "sticker",
    color: "#ffffff",
    size: round(between(0.04, 0.1)),
    points: [round(between(0.12, 0.88)), round(between(0.12, 0.88))],
    shape: "sparkle",
  }));
  return [frame, ...sparkles, ...stickers];
};
