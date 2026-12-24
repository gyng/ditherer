/** The part of a video to export, in seconds. */
export type Marks = { start: number; end: number };

const SHORTEST = 0.01;

/** Moves the start. An end before it no longer makes sense, and becomes the end of the video. */
export const markStart = (marks: Marks | null, at: number, duration: number): Marks => {
  const start = Math.max(0, Math.min(at, duration - SHORTEST));
  return { start, end: marks && marks.end > start ? marks.end : duration };
};

/** Moves the end. A start after it becomes the start of the video. */
export const markEnd = (marks: Marks | null, at: number, duration: number): Marks => {
  const end = Math.min(duration, Math.max(at, SHORTEST));
  return { start: marks && marks.start < end ? marks.start : 0, end };
};

export type Mark = keyof Marks;

/** Moves a mark that is there already, which stops short of the other. */
export const moveMark = (marks: Marks, mark: Mark, to: number, duration: number): Marks =>
  mark === "start"
    ? { ...marks, start: Math.max(0, Math.min(to, marks.end - SHORTEST)) }
    : { ...marks, end: Math.min(duration, Math.max(to, marks.start + SHORTEST)) };

/** Without one of them, and without either there is nothing marked. */
export const clearMark = (marks: Marks, mark: Mark, duration: number): Marks | null => {
  const left = mark === "start" ? { ...marks, start: 0 } : { ...marks, end: duration };
  return left.start <= 0 && left.end >= duration ? null : left;
};

/** A video is seldom exactly where it was sent. */
const NEAR = 0.05;

export const isBefore = (marks: Marks, at: number) => at < marks.start - NEAR;
export const isPast = (marks: Marks, at: number) => at > marks.end + NEAR;
