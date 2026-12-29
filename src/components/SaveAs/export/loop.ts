export function loopBlend(time: number, duration: number, total: number, percent: number) {
  const window = (total * percent) / 100;
  return window > 0 ? Math.max(0, Math.min(1, 1 - (total - time - duration) / window)) : 0;
}
export function* reverseFrames<T>(frames: { canvas: T; durationUs: number }[], start: number) {
  for (let i = frames.length - 2; i > 0; i--) {
    const frame = frames[i];
    yield { ...frame, timestampUs: start };
    start += frame.durationUs;
  }
}
