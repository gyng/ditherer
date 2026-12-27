import { readLiveTab, rememberLiveTab, type LiveTab } from "../Shell/liveTabs";
import { mixTargets } from "./mixTargets";
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import {
  AudioMixer,
  buildAudioConnectionDraft,
  buildNormalizedMetricsDraft,
  type AutoVizMode,
  type OtherMix,
} from "components/App/AudioMixer";
import { useMidiLinks } from "components/App/useMidiLinks";
import type { ShellApp } from "components/Shell/types";
import type { FilterActions, FilterState } from "context/filterContextValue";
import { buildAutoVizConnections } from "utils/autoViz";
import type {
  AudioVizConnection,
  AudioVizMetric,
  GlobalAudioVizModulation,
} from "utils/audioVizBridge";
import {
  getAudioVizSnapshot,
  getSignalSnapshot,
  getGlobalAudioVizModulation,
  hasTarget,
  setGlobalAudioVizModulation,
  subscribeAudioViz,
  subscribeGlobalAudioVizModulation,
  updateAudioVizChannel,
} from "utils/audioVizBridge";
import {
  dispatchRandomCycleSeconds,
  getCurrentRandomCycleSeconds,
  getLastRandomCycleSeconds,
} from "utils/randomCycleBridge";

export const buildGlobalModulation = (
  connectionsDraft: AudioVizConnection[],
  normalizedMetricsDraft: AudioVizMetric[],
): GlobalAudioVizModulation | null => {
  const connections = connectionsDraft
    .filter(
      (connection) =>
        typeof connection.target === "string" &&
        typeof connection.metric === "string" &&
        Number.isFinite(connection.weight),
    )
    .map((connection) => ({ ...connection }));
  const normalizedMetrics = normalizedMetricsDraft.filter(
    (metric, index, all) => typeof metric === "string" && all.indexOf(metric) === index,
  );
  return connections.length > 0 || normalizedMetrics.length > 0
    ? { connections, normalizedMetrics }
    : null;
};

type AudioMappingInputs = {
  state: FilterState;
  actions: FilterActions;
  actionsRef: RefObject<FilterActions>;
  /** Set while a mix follows a chain edit, so both undo together. */
  mixFollowsChainRef: RefObject<boolean>;
  restoredRef: RefObject<boolean>;
};

/** What sound and MIDI move in the chain: the drafts, the editor and the mixer. */
export const useAudioMapping = ({
  state,
  actions,
  actionsRef,
  mixFollowsChainRef,
  restoredRef,
}: AudioMappingInputs) => {
  const [editingAudioEntryId, setEditingAudioEntryId] = useState<string | null>(null);

  const [tab, setTab] = useState<LiveTab>("Play");
  const selectTab = useCallback((next: LiveTab) => {
    setTab(next);
    rememberLiveTab(next);
  }, []);
  const [focusMappings, setFocusMappings] = useState(false);
  const edited = useRef(false);
  const [showChainAudioGlobalEditor, setShowChainAudioGlobalEditor] = useState(false);

  const [audioModConnectionsDraft, setAudioModConnectionsDraft] = useState<AudioVizConnection[]>(
    [],
  );

  const [audioModNormalizedMetricsDraft, setAudioModNormalizedMetricsDraft] = useState<
    AudioVizMetric[]
  >([]);

  const [chainAudioGlobalConnectionsDraft, setChainAudioGlobalConnectionsDraft] = useState<
    AudioVizConnection[]
  >([]);

  const [chainAudioGlobalNormalizedMetricsDraft, setChainAudioGlobalNormalizedMetricsDraft] =
    useState<AudioVizMetric[]>([]);

  const [chainAudioAutoVizMode, setChainAudioAutoVizMode] = useState<AutoVizMode>("balanced");

  const [chainAudioAutoVizOnChainChange, setChainAudioAutoVizOnChainChange] = useState(false);

  const [chainAudioBpmSwapEnabled, setChainAudioBpmSwapEnabled] = useState(false);

  const [chainAudioBpmSwapBeats, setChainAudioBpmSwapBeats] = useState("4");

  const chainAudioBpmSwapRestoreRef = useRef<number | null | undefined>(undefined);

  const midiOnlyRef = useRef(false);
  const audioStartedRef = useRef(new Set<string>());
  /** Listens when a mixer first opens. After that the Listen switch decides. */
  const requestAudioVizPermissions = useCallback((channel: "chain" | "screensaver") => {
    const snapshot = getAudioVizSnapshot(channel);
    if (audioStartedRef.current.has(channel)) return;
    audioStartedRef.current.add(channel);
    // Someone who only uses a MIDI controller has no need of the microphone.
    if (midiOnlyRef.current) return;
    // To share a tab opens a picker, which should not come up by itself.
    if (snapshot.enabled || snapshot.source === "display") return;
    void updateAudioVizChannel(channel, { enabled: true });
  }, []);

  useEffect(() => {
    if (!chainAudioBpmSwapEnabled) {
      if (chainAudioBpmSwapRestoreRef.current !== undefined) {
        dispatchRandomCycleSeconds(chainAudioBpmSwapRestoreRef.current);
        chainAudioBpmSwapRestoreRef.current = undefined;
      }
      return;
    }

    if (chainAudioBpmSwapRestoreRef.current === undefined) {
      chainAudioBpmSwapRestoreRef.current =
        getCurrentRandomCycleSeconds() ?? getLastRandomCycleSeconds() ?? null;
    }

    const beatsPerSwap = Number.parseFloat(chainAudioBpmSwapBeats);
    if (!Number.isFinite(beatsPerSwap) || beatsPerSwap <= 0) {
      return;
    }

    const syncBpmSwap = () => {
      const snapshot = getSignalSnapshot("chain");
      if (
        !snapshot.enabled ||
        snapshot.status !== "live" ||
        !snapshot.detectedBpm ||
        snapshot.detectedBpm <= 0
      ) {
        return;
      }
      const secondsPerSwap = (60 / snapshot.detectedBpm) * beatsPerSwap;
      dispatchRandomCycleSeconds(secondsPerSwap > 0 ? secondsPerSwap : null);
    };

    syncBpmSwap();
    return subscribeAudioViz((changedChannel) => {
      if (changedChannel !== "chain") return;
      syncBpmSwap();
    });
  }, [chainAudioBpmSwapBeats, chainAudioBpmSwapEnabled]);

  const openAudioModEditor = useCallback(
    (entryId: string) => {
      const entry = state.chain.find((item) => item.id === entryId);
      if (!entry) return;
      setTab("Sound");
      setFocusMappings(true);
      setShowChainAudioGlobalEditor(false);
      setEditingAudioEntryId(entryId);
      setAudioModConnectionsDraft(buildAudioConnectionDraft(entry.audioMod));
      setAudioModNormalizedMetricsDraft(buildNormalizedMetricsDraft(entry.audioMod));
      requestAudioVizPermissions("chain");
    },
    [requestAudioVizPermissions, state.chain],
  );

  useEffect(() => {
    if (!editingAudioEntryId || !edited.current) return;
    edited.current = false;
    // Through the ref: actions changes with the state this sets, which would never settle.
    actionsRef.current.setChainAudioModulation(
      editingAudioEntryId,
      buildGlobalModulation(audioModConnectionsDraft, audioModNormalizedMetricsDraft),
    );
  }, [audioModConnectionsDraft, audioModNormalizedMetricsDraft, editingAudioEntryId]);

  const openChainAudioGlobalEditor = useCallback(
    (listen = true) => {
      const modulation = getGlobalAudioVizModulation("chain");
      setEditingAudioEntryId(null);
      setTab(listen ? "Sound" : readLiveTab());
      setFocusMappings(listen);
      setShowChainAudioGlobalEditor(true);
      setChainAudioGlobalConnectionsDraft(buildAudioConnectionDraft(modulation));
      setChainAudioGlobalNormalizedMetricsDraft(buildNormalizedMetricsDraft(modulation));
      if (listen) requestAudioVizPermissions("chain");
    },
    [requestAudioVizPermissions],
  );

  const writingChainMixRef = useRef(false);
  const writeChainMix = useCallback((mix: GlobalAudioVizModulation | null) => {
    writingChainMixRef.current = true;
    setGlobalAudioVizModulation("chain", mix);
    writingChainMixRef.current = false;
  }, []);

  // Undo, saved chains and imports replace the mix from outside. Follow them, or
  // an open mixer would write its own copy back over the new one.
  useEffect(
    () =>
      subscribeGlobalAudioVizModulation((channel) => {
        if (channel !== "chain" || writingChainMixRef.current) return;
        const mix = getGlobalAudioVizModulation("chain");
        // A chain saved with a mix keeps it, even while new chains get a new one.
        if (mix?.connections.length) restoredRef.current = true;
        setChainAudioGlobalConnectionsDraft(buildAudioConnectionDraft(mix));
        setChainAudioGlobalNormalizedMetricsDraft(buildNormalizedMetricsDraft(mix));
        // The same goes for a filter's own mix, whose filter may be gone too.
        setEditingAudioEntryId(null);
      }),
    [],
  );

  useEffect(() => {
    if (!showChainAudioGlobalEditor || !edited.current) return;
    edited.current = false;
    writeChainMix(
      buildGlobalModulation(
        chainAudioGlobalConnectionsDraft,
        chainAudioGlobalNormalizedMetricsDraft,
      ),
    );
  }, [
    writeChainMix,
    chainAudioGlobalConnectionsDraft,
    chainAudioGlobalNormalizedMetricsDraft,
    showChainAudioGlobalEditor,
  ]);

  const editingAudioEntry = editingAudioEntryId
    ? (state.chain.find((entry) => entry.id === editingAudioEntryId) ?? null)
    : null;

  // Agent edits and undo can arrive while a filter is open. Show the reducer's
  // copy without writing the draft back on mount or on external changes.
  useEffect(() => {
    if (!editingAudioEntry) return;
    setAudioModConnectionsDraft(buildAudioConnectionDraft(editingAudioEntry.audioMod));
    setAudioModNormalizedMetricsDraft(buildNormalizedMetricsDraft(editingAudioEntry.audioMod));
  }, [editingAudioEntry?.audioMod]);

  const editingAudioRangeOptions = useMemo(
    () =>
      editingAudioEntry
        ? Object.entries(editingAudioEntry.filter.optionTypes || {}).filter(
            ([optionName, optionType]) =>
              !optionName.startsWith("_") &&
              optionType.type === "RANGE" &&
              (typeof optionType.visibleWhen !== "function" ||
                optionType.visibleWhen(editingAudioEntry.filter.options || {})),
          )
        : [],
    [editingAudioEntry],
  );

  const chainWideRangeOptions = useMemo(() => mixTargets(state.chain), [state.chain]);

  // For effects that should run when steps change, not on every setting.
  const chainWideRangeOptionsRef = useRef(chainWideRangeOptions);
  chainWideRangeOptionsRef.current = chainWideRangeOptions;

  const chainWideOptionValues = useMemo(
    () =>
      Object.fromEntries(
        chainWideRangeOptions.map(([targetKey, optionType]) => {
          const optionName = optionType.optionName || targetKey;
          const separatorIndex = targetKey.indexOf(":");
          const entryId = separatorIndex >= 0 ? targetKey.slice(0, separatorIndex) : targetKey;
          const entry = state.chain.find((item) => item.id === entryId);
          return [targetKey, entry?.filter.options?.[optionName]];
        }),
      ),
    [chainWideRangeOptions, state.chain],
  );

  const chainStructureSignature = useMemo(
    () =>
      state.chain
        .map((entry) => `${entry.id}:${entry.displayName}:${entry.enabled ? 1 : 0}`)
        .join("|"),
    [state.chain],
  );

  const suggestChainMix = () => {
    const next = buildAutoVizConnections(
      chainAudioAutoVizMode,
      chainWideRangeOptionsRef.current,
      chainAudioGlobalConnectionsDraft,
    );
    setChainAudioGlobalConnectionsDraft(next.connections);
    setChainAudioGlobalNormalizedMetricsDraft(next.normalizedMetrics);
    writeChainMix(buildGlobalModulation(next.connections, next.normalizedMetrics));
  };
  const repeatChainMix = (on: boolean) => {
    setChainAudioAutoVizOnChainChange(on);
    if (on && chainAudioGlobalConnectionsDraft.length === 0) suggestChainMix();
  };

  // Only a changed chain gets a new mix: not the switch or style, which would
  // replace a mix made by hand, and not a restored chain, which brings its own.
  const mixedChainRef = useRef<string | null>(null);
  useEffect(() => {
    const restored = restoredRef.current;
    restoredRef.current = false;
    if (mixedChainRef.current === chainStructureSignature) return;
    mixedChainRef.current = chainStructureSignature;
    if (restored || !chainAudioAutoVizOnChainChange) return;
    if (chainWideRangeOptionsRef.current.length === 0) return;
    mixFollowsChainRef.current = true;
    suggestChainMix();
    mixFollowsChainRef.current = false;
  }, [state.chain]);

  // The chain's mix and a step's own mix both move a setting. Each mixer shows
  // one, and counts the other in.
  const otherAudioMix: OtherMix = editingAudioEntry
    ? (getGlobalAudioVizModulation("chain")?.connections ?? []).flatMap((connection) =>
        connection.target.startsWith(`${editingAudioEntry.id}:`)
          ? [
              {
                ...connection,
                target: connection.target.slice(editingAudioEntry.id.length + 1),
                normalized: Boolean(
                  getGlobalAudioVizModulation("chain")?.normalizedMetrics?.includes(
                    connection.metric,
                  ),
                ),
              },
            ]
          : [],
      )
    : state.chain.flatMap((entry) =>
        (entry.audioMod?.connections ?? []).map((connection) => ({
          ...connection,
          target: `${entry.id}:${connection.target}`,
          normalized: Boolean(entry.audioMod?.normalizedMetrics?.includes(connection.metric)),
        })),
      );

  const midi = useMidiLinks(state.chain, actions.setFilterOption);
  midiOnlyRef.current =
    midi.hasLinks &&
    !state.chain.some((entry) => entry.audioMod) &&
    !getGlobalAudioVizModulation("chain");

  const chainPatchPanel = (
    <AudioMixer
      channel="chain"
      midi={midi}
      otherMix={otherAudioMix}
      midiKeyPrefix={editingAudioEntry ? `${editingAudioEntry.id}:` : ""}
      rangeOptions={editingAudioEntry ? editingAudioRangeOptions : chainWideRangeOptions}
      optionValues={
        editingAudioEntry ? editingAudioEntry.filter.options || {} : chainWideOptionValues
      }
      connections={editingAudioEntry ? audioModConnectionsDraft : chainAudioGlobalConnectionsDraft}
      normalizedMetrics={
        editingAudioEntry ? audioModNormalizedMetricsDraft : chainAudioGlobalNormalizedMetricsDraft
      }
      onNormalizedMetricsChange={(metrics) => {
        edited.current = true;
        if (editingAudioEntry) setAudioModNormalizedMetricsDraft(metrics);
        else setChainAudioGlobalNormalizedMetricsDraft(metrics);
      }}
      onConnectionsChange={(connections) => {
        edited.current = true;
        if (editingAudioEntry) setAudioModConnectionsDraft(connections);
        else setChainAudioGlobalConnectionsDraft(connections);
      }}
      {...(editingAudioEntry
        ? {}
        : {
            autoVizMode: chainAudioAutoVizMode,
            onAutoVizModeChange: setChainAudioAutoVizMode,
            autoVizOnChainChange: chainAudioAutoVizOnChainChange,
            onAutoVizOnChainChange: repeatChainMix,
          })}
    />
  );

  const closeAudioEditors = () => {
    setEditingAudioEntryId(null);
    setShowChainAudioGlobalEditor(false);
  };

  const clearAudioEditor = () => {
    if (editingAudioEntry) actions.setChainAudioModulation(editingAudioEntry.id, null);
    else writeChainMix(null);
    closeAudioEditors();
  };

  const shell: ShellApp["audio"] = {
    editing: editingAudioEntry
      ? { name: editingAudioEntry.displayName }
      : showChainAudioGlobalEditor
        ? "chain"
        : null,
    focusMappings,
    tab,
    selectTab,
    openFilter: (entryId) => openAudioModEditor(entryId),
    openChain: openChainAudioGlobalEditor,
    chainMapped: Boolean(
      getGlobalAudioVizModulation("chain")?.connections.some((connection) =>
        hasTarget(state.chain, connection.target),
      ),
    ),
    close: closeAudioEditors,
    clear: clearAudioEditor,
    panel: chainPatchPanel,
    swap: {
      synced: chainAudioBpmSwapEnabled,
      setSynced: setChainAudioBpmSwapEnabled,
      beats: chainAudioBpmSwapBeats,
      setBeats: setChainAudioBpmSwapBeats,
    },
  };

  return {
    chainWideRangeOptions,
    chainWideRangeOptionsRef,
    chainWideOptionValues,
    chainStructureSignature,
    requestAudioVizPermissions,
    chainAudioBpmSwapEnabled,
    shell,
  };
};

export type AudioMapping = ReturnType<typeof useAudioMapping>;
