import { getLanguage, type Language } from "@src/i18n";
import { useMixerSettings } from "utils/mixerSettings";
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type { FilterActions, FilterState } from "context/filterContextValue";
import {
  getGlobalAudioVizModulation,
  setGlobalAudioVizModulation,
  subscribeGlobalAudioVizModulation,
} from "utils/audioVizBridge";
import { describeStep } from "utils/describeStep";
import { getCurrentScreensaverCycleSeconds } from "utils/randomCycleBridge";

type StepLabel = { before: string | null; language: Language; label: string };

/** Undo and redo over snapshots of the state and the chain's audio mix. */
export const useHistory = (state: FilterState, actionsRef: RefObject<FilterActions>) => {
  const [historyVersion, setHistoryVersion] = useState(0);

  const historyRef = useRef<string[]>([]);

  const historyIndexRef = useRef(-1);

  const historyApplyingRef = useRef(false);
  const historyCyclingRef = useRef(false);

  const historyChainStructureRef = useRef<string | null>(null);

  // The chain's mix lives outside the state but in its snapshots, so it needs a
  // nudge to be undoable. Mixes made for a changed chain belong to that change.
  const mixer = useMixerSettings();
  const [mixVersion, setMixVersion] = useState(0);
  const mixFollowsChainRef = useRef(false);
  /** True until the restored chain has been seen, as it comes with its own mix. */
  const restoredRef = useRef(false);
  /** Pictures that were cropped or resized, and what they became. Undo goes back to them. */
  const picturesRef = useRef(new Map<string, FilterState["inputImage"]>());
  const pictureIdOf = (picture: FilterState["inputImage"]) => {
    for (const [id, one] of picturesRef.current) if (one === picture) return id;
    return null;
  };
  const withPicture = (snapshot: string, id: string | null) => {
    const saved = JSON.parse(snapshot) as Record<string, unknown>;
    delete saved.picture;
    return JSON.stringify({ ...saved, ...(id ? { picture: id } : {}) }, null, 2);
  };
  const pictureId = state.video ? null : pictureIdOf(state.inputImage);
  const pictureRef = useRef(state.inputImage);
  pictureRef.current = state.inputImage;
  const exportStep = (current: FilterState) => {
    const step = actionsRef.current.exportState(current, { forUndo: true });
    return pictureId ? withPicture(step, pictureId) : step;
  };
  const exportStepRef = useRef<() => string>(() => "");
  exportStepRef.current = () => exportStep(state);
  useEffect(() => {
    let known = "";
    return subscribeGlobalAudioVizModulation((channel) => {
      if (channel !== "chain") return;
      const mix = getGlobalAudioVizModulation("chain");
      const current = mix?.connections.length ? JSON.stringify(mix) : "";
      if (current === known) return;
      known = current;
      if (mixFollowsChainRef.current) {
        // The changed chain already has its step, so the mix is added to it.
        if (historyIndexRef.current >= 0)
          historyRef.current[historyIndexRef.current] = exportStepRef.current();
      } else {
        setMixVersion((version) => version + 1);
      }
    });
  }, []);

  /** An edit still waiting for its undo step. */
  const pendingSnapshotRef = useRef<string | null>(null);
  const commitSnapshotRef = useRef<(snapshot: string) => void>(() => {});
  useEffect(() => {
    if (picturesRef.current.size > 0 && !pictureId) {
      // Another file is open, and undo must not bring back the last.
      picturesRef.current.clear();
      historyRef.current = historyRef.current.map((step) => withPicture(step, null));
    }
    const snapshot = exportStep(state);
    const chainStructure = JSON.stringify(
      // Each stroke is a step of its own as well.
      [
        pictureId,
        state.animation?.frames,
        ...state.chain.map((entry) => [entry.id, entry.displayName, entry.enabled]),
        ...state.layers.map((layer) => [
          layer.id,
          layer.hidden,
          "strokes" in layer && layer.strokes.length,
        ]),
      ],
    );
    const commitSnapshot = (snapshot: string) => {
      pendingSnapshotRef.current = null;
      const current = historyRef.current[historyIndexRef.current];
      if (current === snapshot) return;
      const next = historyRef.current.slice(0, historyIndexRef.current + 1);
      // A run of random chains is one step, so undo returns to what came before.
      const cycling = Boolean(
        mixer.synced || state.randomCycleSeconds || getCurrentScreensaverCycleSeconds(),
      );
      if (cycling && historyCyclingRef.current) next.pop();
      historyCyclingRef.current = cycling;
      next.push(snapshot);
      historyRef.current = next.slice(-50);
      historyIndexRef.current = historyRef.current.length - 1;
      setHistoryVersion((version) => version + 1);
    };

    commitSnapshotRef.current = commitSnapshot;

    if (historyApplyingRef.current) {
      // Loading can normalize a snapshot. Keep the result in place of the original,
      // so it does not count as a new edit. The next change does.
      historyApplyingRef.current = false;
      historyChainStructureRef.current = chainStructure;
      historyRef.current[historyIndexRef.current] = snapshot;
      return;
    }

    // Chain structure changes are discrete commands: never merge a quick
    // reorder/toggle/remove into the slider debounce or Undo can skip it.
    if (historyChainStructureRef.current !== chainStructure) {
      historyChainStructureRef.current = chainStructure;
      // An edit made just before gets its own step first.
      if (pendingSnapshotRef.current !== null) commitSnapshot(pendingSnapshotRef.current);
      commitSnapshot(snapshot);
      return;
    }

    // Group rapid adjustments, but let the first one be undone immediately.
    // Returning to the current step before the delay preserves any redo steps.
    const wasPending = pendingSnapshotRef.current !== null;
    const changed = snapshot !== historyRef.current[historyIndexRef.current];
    pendingSnapshotRef.current = changed ? snapshot : null;
    if (wasPending !== changed) setHistoryVersion((version) => version + 1);
    if (!changed) return;
    const timeout = window.setTimeout(() => {
      if (pendingSnapshotRef.current === snapshot) commitSnapshot(snapshot);
    }, 220);
    return () => window.clearTimeout(timeout);
  }, [
    pictureId,
    mixVersion,
    mixer,
    state.animation,
    state.chain,
    state.layers,
    state.convertGrayscale,
    state.linearize,
    state.outputScale,
    state.realtimeFiltering,
    state.scale,
    state.scalingAlgorithm,
    state.wasmAcceleration,
    state.webglAcceleration,
  ]);

  /** False if there is nothing to go to. */
  const goTo = useCallback((nextIndex: number) => {
    if (nextIndex === historyIndexRef.current) return false;
    const snapshot = historyRef.current[nextIndex];
    if (!snapshot) return false;
    historyIndexRef.current = nextIndex;
    historyApplyingRef.current = true;
    pendingSnapshotRef.current = null;
    historyCyclingRef.current = false;
    restoredRef.current = true;
    if (picturesRef.current.size > 0) {
      const { picture: id } = JSON.parse(snapshot) as { picture?: string };
      const picture = id && picturesRef.current.get(id);
      if (picture && picture !== pictureRef.current) actionsRef.current.loadImage(picture);
    }
    const slideshowMix = getGlobalAudioVizModulation("screensaver");
    actionsRef.current.importState(snapshot, "undo history");
    setGlobalAudioVizModulation("screensaver", slideshowMix);
    setHistoryVersion((version) => version + 1);
    return true;
  }, []);

  const restoreHistory = useCallback(
    (offset: -1 | 1) => {
      // An edit made just before is the one to undo.
      if (pendingSnapshotRef.current !== null)
        commitSnapshotRef.current(pendingSnapshotRef.current);
      return goTo(historyIndexRef.current + offset);
    },
    [goTo],
  );

  /** What was done, by step. It is only worked out for the list, and once for each. */
  const labelsRef = useRef(new Map<string, StepLabel>());
  const readSteps = useCallback(() => {
    const labels = new Map<string, StepLabel>();
    const language = getLanguage();
    const steps = historyRef.current.map((snapshot, index) => {
      const before = historyRef.current[index - 1] ?? null;
      let known = labelsRef.current.get(snapshot);
      if (known?.before !== before || known.language !== language)
        known = { before, language, label: describeStep(before, snapshot) };
      labels.set(snapshot, known);
      return known.label;
    });
    labelsRef.current = labels;
    return { steps, current: historyIndexRef.current };
  }, []);

  /** For when they have become part of the picture, which undo does not bring back. */
  const forgetLayers = useCallback(() => {
    const without = (snapshot: string) =>
      // As `exportState` writes it, or the present state would not match its own step.
      {
        const saved = JSON.parse(snapshot) as { chain?: { a?: string }[]; an?: unknown };
        // The areas are layers too, and their filters go with them.
        const chain = saved.chain?.filter((entry) => !entry.a);
        delete saved.an;
        return JSON.stringify({ ...saved, ...(chain ? { chain } : {}), y: [] }, null, 2);
      };
    const kept: string[] = [];
    let index = -1;
    historyRef.current.forEach((snapshot, at) => {
      const next = without(snapshot);
      if (kept[kept.length - 1] !== next) kept.push(next);
      if (at === historyIndexRef.current) index = kept.length - 1;
    });
    historyRef.current = kept;
    historyIndexRef.current = index;
    if (pendingSnapshotRef.current !== null)
      pendingSnapshotRef.current = without(pendingSnapshotRef.current);
    actionsRef.current.setAnimation(null, [], 0);
    setHistoryVersion((version) => version + 1);
  }, [actionsRef]);

  /** For a picture that takes the place of the open one, and goes away with undo. */
  const notePicture = useCallback((next: FilterState["inputImage"], gamut = false) => {
    if (pendingSnapshotRef.current !== null) commitSnapshotRef.current(pendingSnapshotRef.current);
    if (picturesRef.current.size === 0) {
      const id = crypto.randomUUID();
      picturesRef.current.set(id, pictureRef.current);
      historyRef.current = historyRef.current.map((step) => withPicture(step, id));
    }
    picturesRef.current.set((gamut ? "gamut-" : "") + crypto.randomUUID(), next);
  }, []);

  /** The next state is the first step. For opening something else altogether. */
  const forgetHistory = useCallback(() => {
    historyRef.current = [];
    picturesRef.current.clear();
    historyIndexRef.current = -1;
    historyChainStructureRef.current = null;
    pendingSnapshotRef.current = null;
    restoredRef.current = true;
    setHistoryVersion((version) => version + 1);
  }, []);

  const pending = pendingSnapshotRef.current !== null;
  const canUndo = historyIndexRef.current > 0 || (pending && historyIndexRef.current === 0);

  const canRedo = !pending && historyIndexRef.current < historyRef.current.length - 1;

  return {
    canUndo,
    canRedo,
    restoreHistory,
    goTo,
    readSteps,
    historyVersion,
    mixFollowsChainRef,
    restoredRef,
    forgetLayers,
    forgetHistory,
    notePicture,
  };
};
