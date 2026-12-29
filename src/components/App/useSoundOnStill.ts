import { pictureInterval } from "utils/pictureFrames";
import { useEffect, useRef, useState } from "react";
import type { FilterActions, FilterState } from "context/filterContextValue";
import {
  MACROS,
  followsSound,
  getActiveAudioVizSnapshot,
  subscribeAudioViz,
} from "utils/audioVizBridge";

const PER_SECOND = 30;
/** How many turns to wait for a slow chain before asking again. */
const PATIENCE = 30;

const listens = () => {
  const { enabled, status } = getActiveAudioVizSnapshot();
  return enabled && status === "live";
};

/** Lets sound move a still. A video brings its own frames, and an animated filter its own loop. */
export const useSoundOnStill = (state: FilterState, actions: FilterActions) => {
  const latestRef = useRef({ state, actions });
  latestRef.current = { state, actions };
  const [isListening, setListening] = useState(listens);
  useEffect(() => subscribeAudioViz(() => setListening(listens())), []);
  useEffect(() => {
    let previous = getActiveAudioVizSnapshot().rawMetrics;
    return subscribeAudioViz(() => {
      const current = getActiveAudioVizSnapshot().rawMetrics;
      const changed = MACROS.some((k) => current[k] !== previous[k]);
      previous = current;
      const { state, actions } = latestRef.current;
      if (
        changed &&
        !state.video &&
        state.inputImage &&
        state.realtimeFiltering &&
        !actions.isAnimating() &&
        !listens()
      )
        actions.filterImageAsync(state.inputCanvas);
    });
  }, []);
  const runs = isListening && !state.video && state.realtimeFiltering && Boolean(state.inputImage);
  useEffect(() => {
    if (!runs) return;
    let shown: unknown = null;
    let waited = 0;
    let moved = false;
    const draw = () =>
      latestRef.current.actions.filterImageAsync(latestRef.current.state.inputCanvas);
    const timer = pictureInterval(() => {
      const { state, actions } = latestRef.current;
      if (actions.isAnimating()) return;
      const follows = state.chain.some(followsSound);
      // Once more after the last connection is gone, to come back to its own settings.
      if (!follows && !moved) return;
      if (state.outputImage === shown && (waited += 1) < PATIENCE) return;
      shown = state.outputImage;
      waited = 0;
      moved = follows;
      draw();
    }, 1000 / PER_SECOND);
    return () => {
      timer();
      if (moved && !latestRef.current.state.video) draw();
    };
  }, [runs]);
};
