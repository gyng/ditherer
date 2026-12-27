import { pictureInterval } from "utils/pictureFrames";
import { useEffect, useRef } from "react";
import type { FilterActions, FilterState } from "context/filterContextValue";
import { GLINTS, GLINTS_PER_SECOND } from "utils/bling";

/** How many turns to wait for a slow chain before asking again. */
const PATIENCE = 20;

/** Keeps glitter moving on a still, or on a video that is paused. A playing one moves it itself. */
export const useGlint = ({
  state,
  actions,
  moves,
}: {
  state: FilterState;
  actions: FilterActions;
  moves: boolean;
}) => {
  const latestRef = useRef({ state, actions });
  latestRef.current = { state, actions };
  const runs = moves && state.realtimeFiltering && Boolean(state.inputImage);
  useEffect(() => {
    if (!runs || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let shown: unknown = null;
    let waited = 0;
    const timer = pictureInterval(() => {
      const { state, actions } = latestRef.current;
      if (state.video && !state.video.paused) return;
      // A chain that is slower than the glitter sets the pace.
      if (state.outputImage === shown && (waited += 1) < PATIENCE) return;
      shown = state.outputImage;
      waited = 0;
      actions.setGlint((state.glint + 1) % GLINTS);
    }, 1000 / GLINTS_PER_SECOND);
    return () => timer();
  }, [runs]);
};
