// Filters that simulate something keep its state between frames. This tells when
// that state no longer belongs to the picture and must be seeded again: at another
// size, when the frames start over (an export or a preview), and when another still
// picture is opened. A video or an animation changes with every frame, so there the
// picture is not compared.
type Seen = { width: number; height: number; frame: number; marks: number[] | null };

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
  _frameIndex?: number;
  _isAnimating?: boolean;
};

/** Which place in the chain a call is for, so that two entries keep their own state. */
export const chainSlot = (options: object): number => (options as RuntimeOptions)._chainIndex ?? 0;

export const createRestartCheck = () => {
  const seen = new Map<number, Seen>();
  return (
    options: object,
    width: number,
    height: number,
    readPixels: () => Uint8ClampedArray | null,
  ): boolean => {
    const { _frameIndex = 0, _isAnimating } = options as RuntimeOptions;
    const slot = chainSlot(options);
    const last = seen.get(slot);
    // A paused video is a still, which is drawn once for each place it is moved to.
    const pixels = _isAnimating ? null : readPixels();
    const marks = pixels ? takeMarks(pixels) : null;
    let drift = 0;
    if (marks && last?.marks) {
      for (let i = 0; i < MARKS; i++) drift += Math.abs(marks[i] - last.marks[i]) / MARKS;
    }
    seen.set(slot, { width, height, frame: _frameIndex, marks: marks ?? last?.marks ?? null });
    return (
      !last ||
      last.width !== width ||
      last.height !== height ||
      _frameIndex <= last.frame ||
      drift > MAX_DRIFT
    );
  };
};
