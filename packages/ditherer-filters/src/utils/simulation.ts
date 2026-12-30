// Filters that simulate something keep its state between frames. This tells when
// that state no longer belongs to the picture and must be seeded again: at another
// size, when the frames start over (an export or a preview), and when another still
// picture is opened. A video or an animation changes with every frame, so there the
// picture is not compared.
type Seen = {
  entry: string | undefined;
  width: number;
  height: number;
  frame: number;
  marks: number[] | null;
};

const MARKS = 64;
const MAX_DRIFT = 4;

const takeMarks = (pixels: Uint8ClampedArray): number[] => {
  const count = pixels.length / 4;
  return Array.from({ length: MARKS }, (_, i) => {
    const at = Math.floor(((i + 0.5) / MARKS) * count) * 4;
    return (pixels[at] + pixels[at + 1] + pixels[at + 2]) / 3;
  });
};

type RuntimeOptions = {
  _chainIndex?: number;
  _chainEntryId?: string;
  _frameIndex?: number;
  _isAnimating?: boolean;
};

/** Which place in the chain a call is for, so that two entries keep their own state. */
export const chainSlot = (options: object): number => (options as RuntimeOptions)._chainIndex ?? 0;

// Compute the next marker separately so a renderer can defer committing it
// until the simulation completes, or safely discard a calibration frame.
export function simulationStart(
  last: Seen | undefined,
  options: object,
  width: number,
  height: number,
  readPixels: () => Uint8ClampedArray | null,
) {
  const { _frameIndex = 0, _isAnimating, _chainEntryId: entry } = options as RuntimeOptions;
  if (last?.entry !== entry) last = undefined;
  // A paused video is a still, which is drawn once for each place it is moved to.
  const pixels = _isAnimating ? null : readPixels();
  const marks = pixels ? takeMarks(pixels) : null;
  let drift = 0;
  if (marks && last?.marks) {
    for (let i = 0; i < MARKS; i++) drift += Math.abs(marks[i] - last.marks[i]) / MARKS;
  }
  const next = { entry, width, height, frame: _frameIndex, marks: marks ?? last?.marks ?? null };
  const restart =
    !last ||
    last.width !== width ||
    last.height !== height ||
    _frameIndex <= last.frame ||
    drift > MAX_DRIFT;
  return { next, restart };
}

export const createRestartCheck = () => {
  const seen = new Map<number, Seen>();
  return (
    options: object,
    width: number,
    height: number,
    readPixels: () => Uint8ClampedArray | null,
  ): boolean => {
    const slot = chainSlot(options);
    const { next, restart } = simulationStart(seen.get(slot), options, width, height, readPixels);
    seen.set(slot, next);
    return restart;
  };
};
