import { useMemo } from "react";
import { useFilter } from "context/useFilter";
import {
  duplicateFrame,
  endFrames,
  frameNow,
  insertFrame,
  MOST_FRAMES,
  moveFrame,
  removeFrame,
  START,
  startFrames,
} from "utils/frames";
import { MOST_LAYERS } from "utils/layers";
import { settle } from "utils/selection";

/** The frames of a drawing: which one shows, and changes to them. */
export const useFrames = () => {
  const { state, actions } = useFilter();
  const { animation, playingFrame, inputImage, video, layers } = state;
  const frame = frameNow(state) ?? 0;
  const shape = inputImage ? inputImage.width / inputImage.height : 1;
  return useMemo(() => {
    const count = animation?.frames ?? 1;
    const isPlaying = playingFrame !== null;
    // What is held goes down first, on the frame it was taken from.
    const still = () => settle(layers, shape);
    const change = (next: typeof layers, frames: number, at: number) =>
      animation && actions.setAnimation({ ...animation, frames }, next, at);
    const go = (to: number) => {
      if (!animation) return;
      const next = ((to % count) + count) % count;
      const settled = still();
      if (settled === layers) actions.showFrame(next);
      else change(settled, count, next);
    };
    return {
      animation,
      /** The one that shows. */
      frame,
      isPlaying,
      /** A video has frames of its own. */
      canStart: Boolean(inputImage) && !video,
      isFull: count >= MOST_FRAMES,
      canDuplicate:
        count < MOST_FRAMES &&
        layers.length + layers.filter((layer) => layer.frame === frame).length <= MOST_LAYERS,
      go,
      toggle: () => {
        if (!animation) return;
        if (isPlaying) actions.showFrame(playingFrame);
        else {
          go(frame);
          actions.showFrame(frame, true);
        }
      },
      /** What is there becomes the first one, and the second is empty. */
      start: () => actions.setAnimation(START, startFrames(still()), 1),
      end: () => actions.setAnimation(null, endFrames(still(), frame), 0),
      add: () =>
        count < MOST_FRAMES && change(insertFrame(still(), frame + 1), count + 1, frame + 1),
      duplicate: () => change(duplicateFrame(still(), frame), count + 1, frame + 1),
      remove: () =>
        count > 1 && change(removeFrame(still(), frame), count - 1, Math.max(0, frame - 1)),
      move: (to: number) => {
        if (to >= 0 && to < count) change(moveFrame(still(), frame, to), count, to);
      },
      setFps: (fps: number) =>
        animation && actions.setAnimation({ ...animation, fps }, layers, frame),
    };
  }, [animation, frame, playingFrame, state.time, inputImage, video, layers, shape, actions]);
};
export type Frames = ReturnType<typeof useFrames>;
