import type { Layer } from "./layers";

/** Drawn frame by frame. A layer with a `frame` is only on that one, and the others are on all. */
export type Animation = { frames: number; fps: number };
export const MOST_FRAMES = 60;
export const MOST_FPS = 30;
export const START: Animation = { frames: 2, fps: 8 };

type Timed = {
  animation: Animation | null;
  /** The one that is chosen, to draw on. */
  frame: number;
  /** The one that shows while they play. */
  playingFrame: number | null;
  video: unknown;
  time: number | null;
};

export const frameAt = ({ frames, fps }: Animation, seconds: number) =>
  // Video timestamps can fall just short of a boundary when rounded to microseconds.
  Math.floor((Math.max(0, seconds) + 0.5e-6) * fps) % frames;

/** Which frame shows. Null without any. */
export const frameNow = ({ animation, frame, playingFrame, video, time }: Timed) => {
  if (!animation) return null;
  // Over a video they go by its time.
  return video
    ? frameAt(animation, time ?? 0)
    : Math.min(playingFrame ?? frame, animation.frames - 1);
};

const lists = new WeakMap<Layer[], Map<number, Layer[]>>();
/** The layers of a frame, and those that are on every one. The same list for the same question. */
export const layersAt = (layers: Layer[], frame: number | null): Layer[] => {
  if (frame === null || layers.every((layer) => layer.frame === undefined)) return layers;
  const known = lists.get(layers) ?? new Map<number, Layer[]>();
  lists.set(layers, known);
  const made = known.get(frame);
  if (made) return made;
  const shown = layers.filter((layer) => layer.frame === undefined || layer.frame === frame);
  known.set(frame, shown);
  return shown;
};

export const validAnimation = (value: unknown): Animation | null => {
  if (!Array.isArray(value)) return null;
  const [frames, fps] = value as unknown[];
  return Number.isInteger(frames) && (frames as number) >= 1 && typeof fps === "number" && fps > 0
    ? { frames: Math.min(MOST_FRAMES, frames as number), fps: Math.min(MOST_FPS, fps) }
    : null;
};

const shift = (layers: Layer[], to: (frame: number) => number) =>
  layers.map((layer) => {
    if (layer.frame === undefined) return layer;
    const frame = to(layer.frame);
    return frame === layer.frame ? layer : { ...layer, frame };
  });

/** Makes room for one at this place. */
export const insertFrame = (layers: Layer[], at: number) =>
  shift(layers, (frame) => (frame >= at ? frame + 1 : frame));

export const removeFrame = (layers: Layer[], at: number) =>
  shift(
    layers.filter(({ frame }) => frame !== at),
    (frame) => (frame > at ? frame - 1 : frame),
  );

/** Its layers once more, on the next one. */
export const duplicateFrame = (layers: Layer[], at: number) =>
  insertFrame(layers, at + 1).flatMap((layer): Layer[] =>
    layer.frame === at ? [layer, { ...layer, id: crypto.randomUUID(), frame: at + 1 }] : [layer],
  );

export const moveFrame = (layers: Layer[], from: number, to: number) =>
  shift(layers, (frame) => {
    if (frame === from) return to;
    if (from < frame && frame <= to) return frame - 1;
    return to <= frame && frame < from ? frame + 1 : frame;
  });

/** What was painted becomes the first frame. Text, pictures and areas stay on all of them. */
export const startFrames = (layers: Layer[]): Layer[] =>
  layers.map((layer) => (layer.kind === "paint" ? { ...layer, frame: 0 } : layer));

/** Only what shows now stays. */
export const endFrames = (layers: Layer[], at: number): Layer[] =>
  layersAt(layers, at).map((layer) => {
    if (layer.frame === undefined) return layer;
    const alone = { ...layer };
    delete alone.frame;
    return alone;
  });
