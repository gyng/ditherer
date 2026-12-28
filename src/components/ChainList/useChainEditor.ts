import { useMixerSettings } from "utils/mixerSettings";
import { filterClipboard, type CopiedFilters } from "./filterClipboard";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useFilter } from "context/useFilter";
import { MAX_CHAIN_LENGTH, type ChainEntry } from "reducers/filters";
import { PALETTE, filterIndex, sameTrack, type FilterMix } from "@gyng/ditherer-filters";
import type { BranchChange } from "reducers/branches";
import { buildPresetSignatureMap, getChainSignature, type ChainPreset } from "./presets";
import {
  findFilter,
  pickPreset,
  pickRandomChain,
  picksPreset,
  resolvePresetFilter,
  type FilterChoice,
} from "./randomLook";
import { randomizeOptions } from "./randomize";
import {
  dispatchRandomCycleSeconds,
  getCurrentScreensaverCycleSeconds,
  getLastRandomCycleSeconds,
  getCycleBeatChannel,
  notifyScreensaverChainSwap,
  setRememberedRandomCycleSeconds,
  subscribeRandomCycleSeconds,
  subscribeScreensaverCycleSeconds,
} from "utils/randomCycleBridge";
import { getSignalSnapshot, subscribeAudioViz } from "utils/audioVizBridge";
import { isFlatImage } from "utils/flatImage";

const BLANK_CHECK_MS = 300;
const MAX_BLANK_RETRIES = 3;
import { loadUserChains, USER_CHAIN_PREFIX, type SavedChain } from "./saved";
const SAVED_CHAINS_EVENT = "ditherer-saved-chains-change";
const DEFAULT_CYCLE_SECONDS = 2;

export type { SavedChain } from "./saved";
export type { FilterChoice };

export interface ChainEditor {
  /** The filters of the area that is being edited, or of the whole picture. */
  chain: ChainEntry[];
  /** Those of every area too. */
  allFilters: ChainEntry[];
  activeIndex: number;
  activeEntry: ChainEntry | null;
  /** Only the "None" placeholder is left. */
  isEmpty: boolean;
  /** Whether any group has a filter that the mixer could move. */
  canMix: boolean;
  isFull: boolean;
  maxLength: number;
  inputCanvas: HTMLCanvasElement | null;

  setActive: (index: number) => void;
  /** Appends a filter, taking the placeholder's place in an empty chain. */
  add: (choice: FilterChoice) => void;
  replace: (id: string, choice: FilterChoice) => void;
  toggle: (id: string) => void;
  setResolution: (id: string, resolution: number | null) => void;
  setMix: (id: string, mix: FilterMix | null) => void;
  /** Puts one behind another: on the same line, or behind the branch that ends there. */
  insert: (id: string, choice: FilterChoice, onMain?: boolean) => void;
  /** Starts a branch beside a filter, or adds to the one that it is on. */
  addBranch: (id: string, choice: FilterChoice) => void;
  /** Changes the branch that a filter is on. Null puts its filters on the main line. */
  setBranch: (id: string, change: BranchChange | null) => void;
  duplicate: (id: string) => void;
  /** What was copied, also from another picture. */
  copied: CopiedFilters | null;
  copy: (id: string) => void;
  copyBranch: (id: string) => void;
  copyAll: () => void;
  /** False when there is nothing to paste, or no room for it. */
  canPaste: boolean;
  /** Puts what was copied behind a filter, or behind the open one. A branch goes beside it. */
  paste: (id?: string, onMain?: boolean) => void;
  pasteSettings: (id: string) => void;
  reset: (id: string) => void;
  reroll: (id: string) => void;
  /** Removing the last entry leaves the "None" placeholder. */
  remove: (id: string) => void;
  move: (from: number, to: number) => void;
  clear: () => void;

  randomLook: () => void;
  randomChain: () => void;
  loadPreset: (preset: ChainPreset) => void;
  /** The curated look the chain currently equals. */
  matchedPreset: ChainPreset | null;

  /** Seconds between random chains, or null when not cycling. */
  cycleSeconds: number | null;
  /** The value to offer when cycling is off. */
  suggestedCycleSeconds: number;
  /** Null or 0 stops. Returns false, changing nothing, for an invalid number. */
  setCycleSeconds: (seconds: number | null) => boolean;

  savedChains: SavedChain[];
  /** The saved chain loaded last, until another look is loaded. */
  loadedSavedChain: SavedChain | null;
  /** Saves under a trimmed name, replacing any chain of that name. */
  saveChain: (name: string) => boolean;
  loadSavedChain: (name: string) => void;
  deleteSavedChain: (name: string) => void;

  preview: {
    pinned: ReadonlySet<string>;
    togglePin: (id: string) => void;
    /** The entry's output, or its last good one while the cache is refilling. */
    getCanvas: (id: string, once?: boolean) => HTMLCanvasElement | null;
  };

  /** Alt+arrows reorder, arrows select, Space toggles, Delete removes. */
  handleKeyDown: (event: KeyboardEvent, index?: number) => void;
}

const resolveDefaults = (name: string) => {
  const match = findFilter(name);
  return (match?.filter.defaults || match?.filter.options || {}) as Record<string, unknown>;
};

const logGeneratedChain = (reason: string, names: string[]) =>
  console.info(`[random-chain:${reason}]`, names.join(" -> "));

/**
 * All chain editing. Mount it exactly once: it owns the random-cycle ticker that
 * slideshow relies on.
 */
export const useChainEditor = (showing = false): ChainEditor => {
  const { synced, beats } = useMixerSettings();
  const { state, actions } = useFilter();
  const { chain: allFilters, randomCycleSeconds } = state;
  const activeEntry = allFilters[state.activeIndex] ?? null;
  const area = activeEntry?.area;
  const chain = useMemo(
    () => allFilters.filter((entry) => entry.area === area),
    [allFilters, area],
  );
  /** Those of an area are next to each other. */
  const start = Math.max(0, allFilters.indexOf(chain[0]));
  const activeIndex = state.activeIndex - start;
  const setActive = (index: number) => actions.chainSetActive(start + index);
  const move = (from: number, to: number) => actions.chainReorder(start + from, start + to);
  const isFull = allFilters.length >= MAX_CHAIN_LENGTH;
  const isEmpty = chain.length === 0 || (chain.length === 1 && chain[0].displayName === "None");
  const findEntry = (id: string) => chain.find((entry) => entry.id === id);

  // Entries

  const copied = filterClipboard.use();
  const clear = () => actions.selectFilter("None", filterIndex.None);

  const add = ({ displayName, filter }: FilterChoice) => {
    const placeholder = isEmpty ? chain[0] : undefined;
    if (!placeholder) {
      // The line that is open goes on.
      const branch = activeEntry?.branch;
      const last = branch && chain.filter((entry) => sameTrack(entry, activeEntry)).pop();
      actions.chainAdd(displayName, filter, last ? { behind: last.id } : {});
      return;
    }
    if (!placeholder.enabled) actions.chainToggle(placeholder.id);
    actions.chainReplace(placeholder.id, displayName, filter);
  };

  const reset = (id: string) => {
    const entry = findEntry(id);
    const match = entry && findFilter(entry.displayName);
    if (!match) return;
    actions.chainReplace(id, entry.displayName, match.filter);
    actions.chainSetMix(id, null);
  };

  const reroll = (id: string) => {
    const entry = findEntry(id);
    if (!entry) return;
    actions.chainReplace(id, entry.displayName, {
      ...entry.filter,
      options: randomizeOptions(entry.filter),
    });
  };

  const remove = (id: string) => {
    if (chain.length <= 1) clear();
    else actions.chainRemove(id);
  };

  const handleKeyDown = (event: KeyboardEvent, index = activeIndex) => {
    const entry = chain[index];
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        if (index >= chain.length - 1) break;
        if (event.altKey) move(index, index + 1);
        else setActive(index + 1);
        break;
      case "ArrowUp":
        event.preventDefault();
        if (index <= 0) break;
        if (event.altKey) move(index, index - 1);
        else setActive(index - 1);
        break;
      case " ":
        event.preventDefault();
        if (entry) actions.chainToggle(entry.id);
        break;
      case "Delete":
      case "Backspace":
        event.preventDefault();
        if (entry) remove(entry.id);
        break;
    }
  };

  // Pinned previews

  const [pinned, setPinned] = useState<ReadonlySet<string>>(new Set());
  // The intermediate-output cache can momentarily return null between realtime
  // frames; keep the last good canvas so previews don't unmount and flicker.
  const lastPreviewCanvasRef = useRef<Map<string, HTMLCanvasElement>>(new Map());

  const togglePin = (id: string) =>
    setPinned((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const getPreviewCanvas = (id: string, once?: boolean): HTMLCanvasElement | null => {
    const canvas = actions.getIntermediatePreview(id, once);
    // Old ones are used again for other pictures, and a glance keeps what it drew.
    if (once) return canvas;
    if (canvas) {
      lastPreviewCanvasRef.current.set(id, canvas);
      return canvas;
    }
    return lastPreviewCanvasRef.current.get(id) ?? null;
  };

  useEffect(() => {
    const liveIds = new Set(allFilters.map((entry) => entry.id));
    for (const id of lastPreviewCanvasRef.current.keys()) {
      if (!liveIds.has(id)) lastPreviewCanvasRef.current.delete(id);
    }
    setPinned((current) => {
      const next = new Set([...current].filter((id) => liveIds.has(id)));
      return next.size === current.size ? current : next;
    });
  }, [allFilters]);

  // Looks and saved chains

  const [savedChains, setSavedChains] = useState<SavedChain[]>(loadUserChains);
  const [loadedSavedName, setLoadedSavedName] = useState<string | null>(null);

  useEffect(() => {
    const syncSavedChains = () => setSavedChains(loadUserChains());
    window.addEventListener(SAVED_CHAINS_EVENT, syncSavedChains);
    return () => window.removeEventListener(SAVED_CHAINS_EVENT, syncSavedChains);
  }, []);

  const saveChain = (rawName: string) => {
    const name = rawName.trim();
    if (!name) return false;
    const filters = chain.map((entry) => entry.displayName);
    const saved: SavedChain = {
      name,
      desc: filters.join(" -> "),
      filters,
      stateJson: actions.exportState(state, { area }),
    };
    try {
      localStorage.setItem(USER_CHAIN_PREFIX + name, JSON.stringify(saved));
    } catch {
      return false;
    }
    window.dispatchEvent(new Event(SAVED_CHAINS_EVENT));
    return true;
  };

  const loadSavedChain = (name: string) => {
    const saved = savedChains.find((candidate) => candidate.name === name);
    if (!saved) return;
    actions.importState(saved.stateJson, "saved look");
    setLoadedSavedName(saved.name);
  };

  const deleteSavedChain = (name: string) => {
    localStorage.removeItem(USER_CHAIN_PREFIX + name);
    setSavedChains(loadUserChains());
    if (loadedSavedName === name) setLoadedSavedName(null);
  };

  const replaceChain = (choices: FilterChoice[]) => {
    const [first, ...rest] = choices;
    if (!first) return;
    // selectFilter resets the chain to one entry.
    actions.selectFilter(first.displayName, first.filter, {
      mix: first.mix ?? null,
      branch: first.branch ?? null,
    });
    for (const { displayName, filter, mix, branch } of rest) {
      actions.chainAdd(displayName, filter, { mix: mix ?? null, branch: branch ?? null });
    }
  };

  const loadPreset = (preset: ChainPreset) => {
    setLoadedSavedName(null);
    const choices = preset.filters.map(resolvePresetFilter);
    if (choices[0]) replaceChain(choices.filter((choice) => choice !== null));
  };

  const lastLookRef = useRef<ChainPreset | null>(null);
  const generateLook = (reason: string) => {
    const preset = pickPreset(lastLookRef.current);
    if (!preset) return;
    logGeneratedChain(
      reason,
      preset.filters.map((entry) => entry.name),
    );
    lastLookRef.current = preset;
    loadPreset(preset);
  };

  const generateChain = (reason: string) => {
    const choices = pickRandomChain();
    if (choices.length === 0) return;
    logGeneratedChain(
      reason,
      choices.map((choice) => choice.displayName),
    );
    replaceChain(choices);
  };

  const presetBySignature = useMemo(() => buildPresetSignatureMap(resolveDefaults), []);
  const matchedPreset = useMemo(
    () => presetBySignature.get(getChainSignature(chain, resolveDefaults)) ?? null,
    [chain, presetBySignature],
  );

  // Random cycling

  const [screensaverCycleSeconds, setScreensaverCycleSeconds] = useState<number | null>(
    getCurrentScreensaverCycleSeconds(),
  );
  /** A slideshow is of the whole picture, whichever area was being edited. */
  const leaveArea = () => {
    if (area) actions.chainSetActive(0);
  };
  const generatorsRef = useRef({ generateChain, generateLook, leaveArea });
  useEffect(() => {
    generatorsRef.current = { generateChain, generateLook, leaveArea };
  });

  useEffect(() => {
    if (randomCycleSeconds != null && randomCycleSeconds > 0) {
      setRememberedRandomCycleSeconds(randomCycleSeconds);
    }
  }, [randomCycleSeconds]);

  // BPM-synced cycling updates the target period on every detected-tempo
  // frame. Driving the swap with setInterval(activeCycleSeconds) would
  // reset elapsed=0 on each tempo update, so the swap never fires for the
  // fast-drifting case the sync is meant to power. Instead, run a fixed-
  // cadence tick that checks accumulated elapsed against a live target
  // pulled from refs — tempo drift only updates the target, not the
  // running clock.
  const cycleTickStateRef = useRef<{ seconds: number | null; inScreensaver: boolean }>({
    seconds: null,
    inScreensaver: false,
  });
  const cycleLastSwapAtRef = useRef<number>(0);

  useEffect(() => {
    const inScreensaver = screensaverCycleSeconds != null && screensaverCycleSeconds > 0;
    const period = (seconds: number | null | undefined) => {
      const wasInactive = cycleTickStateRef.current.seconds == null;
      const active = seconds != null && Number.isFinite(seconds) && seconds > 0 ? seconds : null;
      cycleTickStateRef.current = { seconds: active, inScreensaver };
      if (active != null && wasInactive) cycleLastSwapAtRef.current = performance.now();
      if (active == null) cycleLastSwapAtRef.current = 0;
    };
    // A show owns its own clock. Never randomize the editor behind it.
    if (showing) return period(null);
    if (inScreensaver || !synced)
      return period(inScreensaver ? screensaverCycleSeconds : randomCycleSeconds);
    // The derived interval is transient. Saving it as a timer would start a
    // recipient's chain cycling even with no signal.
    const sync = () => {
      const signal = getSignalSnapshot("chain");
      period(
        signal.enabled && signal.status === "live" && signal.detectedBpm && signal.detectedBpm > 0
          ? (60 * Number(beats)) / signal.detectedBpm
          : null,
      );
    };
    sync();
    return subscribeAudioViz((channel) => {
      if (channel === "chain") sync();
    });
  }, [randomCycleSeconds, screensaverCycleSeconds, showing, synced, beats]);

  // Some random chains leave nothing to see. They are replaced as soon as that
  // shows, a few times at most, without moving the next swap.
  const blankRetriesRef = useRef(0);
  const outputRef = useRef({ input: state.inputImage, output: state.outputImage });
  outputRef.current = { input: state.inputImage, output: state.outputImage };
  const shownChainRef = useRef({ at: 0, before: state.outputImage });

  useEffect(() => {
    /** Swaps if the period is over, give or take some milliseconds. */
    const showNext = (inScreensaver: boolean) => {
      shownChainRef.current = { at: performance.now(), before: outputRef.current.output };
      if (inScreensaver) generatorsRef.current.leaveArea();
      if (inScreensaver && picksPreset()) {
        generatorsRef.current.generateLook("screensaver-preset");
      } else {
        generatorsRef.current.generateChain(inScreensaver ? "screensaver-chain" : "timer-chain");
      }
    };
    const replaceBlank = () => {
      const { seconds, inScreensaver } = cycleTickStateRef.current;
      const { at, before } = shownChainRef.current;
      const { input, output } = outputRef.current;
      if (seconds == null || at === 0 || !input || !output || output === before) return;
      // Effects that build up over time get a moment to do so.
      if (performance.now() - at < BLANK_CHECK_MS) return;
      shownChainRef.current.at = 0;
      if (blankRetriesRef.current >= MAX_BLANK_RETRIES) return;
      if (!isFlatImage(output) || isFlatImage(input)) return;
      blankRetriesRef.current += 1;
      showNext(inScreensaver);
    };
    const swapWhenDue = (allowance: number) => {
      const { seconds, inScreensaver } = cycleTickStateRef.current;
      if (seconds == null) return;
      const now = performance.now();
      if (now - cycleLastSwapAtRef.current < seconds * 1000 + allowance) return;
      cycleLastSwapAtRef.current = now;
      if (inScreensaver) notifyScreensaverChainSwap();
      blankRetriesRef.current = 0;
      showNext(inScreensaver);
    };
    // Beat-synced swaps land on a beat, up to half a beat early or late. The
    // timer covers the rest, and steps in when the beats stop.
    const id = setInterval(() => {
      swapWhenDue(getCycleBeatChannel() ? 1000 : 0);
      replaceBlank();
    }, 100);
    const unsubscribe = subscribeAudioViz((channel) => {
      if (channel !== getCycleBeatChannel()) return;
      const { detectedBpm, rawMetrics } = getSignalSnapshot(channel);
      if (detectedBpm && rawMetrics.beat === 1) swapWhenDue(-30000 / detectedBpm);
    });
    return () => {
      clearInterval(id);
      unsubscribe();
    };
  }, []);

  useEffect(
    () =>
      subscribeRandomCycleSeconds((seconds) => {
        actions.setRandomCycleSeconds(seconds == null || seconds <= 0 ? null : seconds);
      }),
    [],
  );

  useEffect(
    () =>
      subscribeScreensaverCycleSeconds((seconds) => {
        setScreensaverCycleSeconds(seconds == null || seconds <= 0 ? null : seconds);
      }),
    [],
  );

  const setCycleSeconds = (seconds: number | null) => {
    if (seconds !== null && (!Number.isFinite(seconds) || seconds < 0)) return false;
    dispatchRandomCycleSeconds(seconds === 0 ? null : seconds);
    return true;
  };

  return {
    chain,
    allFilters,
    activeIndex,
    activeEntry,
    isEmpty,
    canMix: allFilters.some(({ displayName }) => displayName !== "None"),
    isFull,
    maxLength: MAX_CHAIN_LENGTH,
    inputCanvas: state.inputCanvas instanceof HTMLCanvasElement ? state.inputCanvas : null,

    setActive,
    add,
    replace: (id, { displayName, filter }) => {
      const old = findEntry(id);
      const palette = old?.filter.options?.palette;
      if (
        palette &&
        old?.filter.optionTypes?.palette?.type === PALETTE &&
        filter.optionTypes?.palette?.type === PALETTE &&
        findFilter(old.displayName)?.category === "Dithering" &&
        findFilter(displayName)?.category === "Dithering"
      ) {
        filter = { ...filter, options: { ...filter.options, palette } };
      }
      actions.chainReplace(id, displayName, filter);
    },
    toggle: (id) => actions.chainToggle(id),
    setResolution: (id, resolution) => actions.chainSetResolution(id, resolution),
    setMix: (id, mix) => actions.chainSetMix(id, mix),
    insert: (id, { displayName, filter }, onMain = false) =>
      actions.chainAdd(displayName, filter, { behind: id, ...(onMain && { branch: null }) }),
    addBranch: (id, { displayName, filter }) =>
      actions.chainAdd(displayName, filter, { beside: id }),
    setBranch: (id, change) => actions.chainSetBranch(id, change),
    duplicate: (id) => actions.chainDuplicate(id),
    copied,
    copy: (id) => {
      const entry = findEntry(id);
      if (!entry) return;
      const alone = { ...entry };
      delete alone.branch;
      filterClipboard.copy({ entries: [alone], isBranch: false, label: entry.displayName });
    },
    copyBranch: (id) => {
      const entry = findEntry(id);
      if (!entry?.branch) return;
      const entries = chain.filter((one) => sameTrack(one, entry));
      filterClipboard.copy({ entries, isBranch: true, label: "branch" });
    },
    copyAll: () => {
      if (isEmpty) return;
      const label = chain.length === 1 ? chain[0].displayName : `${chain.length} filters`;
      filterClipboard.copy({ entries: chain, isBranch: false, label });
    },
    canPaste:
      copied !== null &&
      allFilters.length - (isEmpty ? 1 : 0) + copied.entries.length <= MAX_CHAIN_LENGTH,
    paste: (id, onMain = false) => {
      const behind = id ?? activeEntry?.id;
      if (!copied || !behind) return;
      actions.chainPaste(
        copied.entries,
        behind,
        onMain ? "main" : copied.isBranch ? "branch" : "line",
      );
    },
    pasteSettings: (id) => {
      const from = copied?.entries[0];
      if (from) actions.chainPasteSettings(id, from);
    },
    reset,
    reroll,
    remove,
    move,
    clear,

    randomLook: () => generateLook("manual-preset"),
    randomChain: () => generateChain("manual"),
    loadPreset,
    matchedPreset,

    cycleSeconds: randomCycleSeconds ?? null,
    suggestedCycleSeconds:
      randomCycleSeconds ?? getLastRandomCycleSeconds() ?? DEFAULT_CYCLE_SECONDS,
    setCycleSeconds,

    savedChains,
    loadedSavedChain: savedChains.find((saved) => saved.name === loadedSavedName) ?? null,
    saveChain,
    loadSavedChain,
    deleteSavedChain,

    preview: {
      pinned,
      togglePin,
      getCanvas: getPreviewCanvas,
    },

    handleKeyDown,
  };
};
