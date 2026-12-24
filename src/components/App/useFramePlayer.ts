import { useEffect, useRef } from "react";
import type { FilterActions, FilterState } from "context/filterContextValue";

/** How many turns to wait for a slow chain before going on without its result. */
const PATIENCE = 30;

/** Shows one frame of a drawing after another. A video that plays moves them itself. */
export const useFramePlayer = (state: FilterState, actions: FilterActions) => {
  const latestRef = useRef({ state, actions });
  latestRef.current = { state, actions };
  const plays = state.playingFrame !== null && !state.video;
  const fps = state.animation?.fps ?? 1;
  useEffect(() => {
    if (!plays) return;
    let shown: unknown = null;
    let waited = 0;
    const timer = window.setInterval(() => {
      const { state, actions } = latestRef.current;
      const { animation, playingFrame } = state;
      if (document.hidden || !animation || playingFrame === null) return;
      // No frame is left out, so a slow chain plays slower.
      if (state.realtimeFiltering && state.outputImage === shown && (waited += 1) < PATIENCE)
        return;
      shown = state.outputImage;
      waited = 0;
      actions.showFrame((playingFrame + 1) % animation.frames, true);
    }, 1000 / fps);
    return () => window.clearInterval(timer);
  }, [plays, fps]);
};
