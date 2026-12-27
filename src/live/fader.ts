import type { Driver } from "./show";
export type Deck = "A" | "B";
export const effects = ["fade", "wipe", "bayer", "luma", "slide", "glitch", "custom"] as const;
export type Effect = {
  type: (typeof effects)[number];
  angle?: number;
  softness?: number;
  shader?: string;
};
export function validateEffect(raw: unknown): asserts raw is Effect {
  const e = raw as Effect;
  const keys =
    e?.type === "custom"
      ? ["type", "shader"]
      : e?.type === "wipe"
        ? ["type", "angle", "softness"]
        : ["type"];
  if (
    !e ||
    !effects.includes(e.type) ||
    Object.keys(e).some((k) => !keys.includes(k)) ||
    (e.type === "custom" &&
      (typeof e.shader !== "string" || !e.shader.trim() || e.shader.length > 16384)) ||
    (e.angle !== undefined && (!Number.isFinite(e.angle) || Math.abs(e.angle) > 360)) ||
    (e.softness !== undefined && (!Number.isFinite(e.softness) || e.softness < 0 || e.softness > 1))
  )
    throw new Error("Invalid transition effect");
}
export const endpoint = (value: number): Deck | null =>
  value <= 0 ? "A" : value >= 1 ? "B" : null;
export const pickup = (value: number, previous: number | null, next: number) =>
  Math.abs(next - value) <= 1 / 127 ||
  (previous !== null && (previous - value) * (next - value) <= 0);
export type Move = { from: number; to: number; start: number; beats: number };
export function faderAt(move: Move, beat: number) {
  const t = move.beats ? (beat - move.start) / move.beats : 1;
  return t >= 1 ? move.to : t <= 0 ? move.from : move.from + (move.to - move.from) * t;
}
export type Motion = Move & { driver: Driver };
