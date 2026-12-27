// Only picture work migrates. Keep the editor's time origin even when the
// callbacks come from a younger window. A cancelled callback can already be
// in the browser's list for this frame, so check its generation on delivery.
let screen: Window | null = null;
let generation = 0;
let serial = 0;
const frames = new Map<number, { native: number; draw: FrameRequestCallback }>();
const intervals = new Set<() => void>();
const host = () => screen ?? window;

function schedule(id: number, draw: FrameRequestCallback) {
  const ticket = generation;
  const native = host().requestAnimationFrame((time) => {
    if (ticket !== generation || !frames.delete(id)) return;
    draw(screen ? performance.now() : time);
  });
  frames.set(id, { native, draw });
}
export function pictureFrame(draw: FrameRequestCallback) {
  const id = ++serial;
  schedule(id, draw);
  return id;
}
export function cancelPictureFrame(id: number) {
  const job = frames.get(id);
  if (job && frames.delete(id)) host().cancelAnimationFrame(job.native);
}
export function pictureInterval(draw: () => void, ms: number) {
  let previous = host();
  const start = () => {
    const ticket = generation;
    return previous.setInterval(() => {
      if (ticket === generation && !previous.document?.hidden) draw();
    }, ms);
  };
  let timer = start();
  const move = () => {
    previous.clearInterval(timer);
    previous = host();
    timer = start();
  };
  intervals.add(move);
  return () => {
    intervals.delete(move);
    previous.clearInterval(timer);
  };
}
export function setPictureWindow(next: Window | null) {
  if (screen === next) return;
  const old = host();
  generation++;
  screen = next;
  for (const [id, { native, draw }] of frames) {
    old.cancelAnimationFrame(native);
    schedule(id, draw);
  }
  for (const move of intervals) move();
}
