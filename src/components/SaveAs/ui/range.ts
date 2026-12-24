const MIN_RANGE_SECONDS = 0.01;

/** Keep an export range at least one step long, whichever end is moved. */
export const clampRangeStart = (start: number, end: number) =>
  Math.min(start, Math.max(0, end - MIN_RANGE_SECONDS));

export const clampRangeEnd = (end: number, start: number, duration: number) =>
  Math.max(end, Math.min(duration, start + MIN_RANGE_SECONDS));
