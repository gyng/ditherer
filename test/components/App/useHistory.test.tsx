import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { useHistory } from "components/App/useHistory";
import type { FilterActions, FilterState } from "context/filterContextValue";
import type { Animation } from "utils/frames";
import type { Layer } from "utils/layers";
import { getGlobalAudioVizModulation, setGlobalAudioVizModulation } from "utils/audioVizBridge";

type Look = {
  steps: string[];
  scale: number;
  layers?: Layer[];
  randomCycleSeconds?: number | null;
};

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});

let history: ReturnType<typeof useHistory>;
let look: Look;
let root: Root;

const render = () => act(() => root.render(<Probe />));
const actions = {
  // Indented, as the app writes it.
  exportState: ({ chain, scale, layers }: FilterState) =>
    JSON.stringify(
      {
        steps: chain.map((entry) => entry.displayName),
        scale,
        y: layers,
        mix: getGlobalAudioVizModulation("chain"),
      },
      null,
      2,
    ),
  setAnimation: (animation: Animation | null, layers: Layer[]) => {
    look = { ...look, layers, animation };
  },
  importState: (snapshot: string) => {
    const { mix, y, ...rest } = JSON.parse(snapshot);
    look = { ...rest, ...(y?.length ? { layers: y } : {}) };
    setGlobalAudioVizModulation("chain", mix);
  },
} as unknown as FilterActions;

const NO_LAYERS: Layer[] = [];
const Probe = () => {
  const { steps, layers = NO_LAYERS, ...settings } = look;
  // Loading a snapshot gives steps new ids, as the app does.
  const chain = steps.map((displayName) => ({ id: displayName, displayName, enabled: true }));
  const state = {
    ...settings,
    layers,
    chain: useStable(chain),
  } as unknown as FilterState;
  history = useHistory(state, { current: actions });
  return null;
};

/** Keeps a chain's identity between renders, as the reducer does. */
let lastChain: unknown[] = [];
const useStable = <T,>(chain: T[]) => {
  if (JSON.stringify(chain) !== JSON.stringify(lastChain)) lastChain = chain;
  return lastChain as T[];
};

const edit = (change: Partial<Look>) => {
  look = { ...look, ...change };
  render();
};
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));
const go = (offset: -1 | 1) => {
  act(() => history.restoreHistory(offset));
  render();
  wait(1000);
};
const undo = () => go(-1);
const redo = () => go(1);

describe("useHistory", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    look = { steps: ["A"], scale: 1 };
    lastChain = [];
    setGlobalAudioVizModulation("chain", null);
    root = createRoot(document.createElement("div"));
    render();
    wait(1000);
  });

  afterEach(() => {
    act(() => root.unmount());
    setGlobalAudioVizModulation("chain", null);
    vi.useRealTimers();
  });

  it("joins settings changed in quick succession, and separates later ones", () => {
    expect(history.canUndo).toBe(false);
    edit({ scale: 2 });
    wait(100);
    edit({ scale: 3 });
    wait(1000);
    edit({ scale: 4 });
    wait(1000);

    undo();
    expect(look.scale).toBe(3);
    undo();
    expect(look.scale).toBe(1);
    expect(history.canUndo).toBe(false);
    redo();
    redo();
    expect(look.scale).toBe(4);
    expect(history.canRedo).toBe(false);
  });

  it("gives every chain edit its own step, and an unsettled setting too", () => {
    edit({ scale: 2 });
    edit({ steps: ["A", "B"] });
    edit({ steps: ["B", "A"] });
    undo();
    expect(look.steps).toEqual(["A", "B"]);
    undo();
    expect(look).toEqual({ steps: ["A"], scale: 2 });
    undo();
    expect(look).toEqual({ steps: ["A"], scale: 1 });
  });

  it.each(["paint", "area"] as const)("undoes quick strokes of %s one by one", (kind) => {
    const stroke = { kind: "brush" as const, color: "#808080", size: 0.1, points: [0.5, 0.5] };
    const strokes = (count: number) =>
      edit({ layers: [{ id: "a", kind, x: 0, y: 0, strokes: Array(count).fill(stroke) }] });
    for (const count of [1, 2, 3]) strokes(count);
    undo();
    expect(look.layers?.map((layer) => "strokes" in layer && layer.strokes.length)).toEqual([2]);
  });

  it("forgets layers in every step, and keeps the rest to undo and redo", () => {
    edit({ layers: [{ id: "a", kind: "paint", x: 0, y: 0, strokes: [] }] });
    edit({ scale: 2 });
    wait(1000);
    edit({ scale: 3 });
    wait(1000);
    undo();
    act(() => history.forgetLayers());
    render();
    wait(1000);
    expect(history.canRedo).toBe(true);
    undo();
    expect(look).toEqual({ steps: ["A"], scale: 1 });
    expect(history.canUndo).toBe(false);
    redo();
    redo();
    expect(look).toEqual({ steps: ["A"], scale: 3 });
  });

  it("says whether there was anything to undo, also for an edit that has not settled", () => {
    const tryUndo = () => {
      let undone = false;
      act(() => {
        undone = history.restoreHistory(-1);
      });
      render();
      return undone;
    };
    expect(tryUndo()).toBe(false);
    edit({ scale: 2 });
    expect(tryUndo()).toBe(true);
    expect(look.scale).toBe(1);
  });

  it("makes undo and redo available while the first setting edit settles", () => {
    edit({ scale: 2 });
    expect(history.canUndo).toBe(true);
    undo();
    expect(history.canRedo).toBe(true);
    edit({ scale: 3 });
    expect(history.canRedo).toBe(false);
    edit({ scale: 1 });
    expect(history.canUndo).toBe(false);
    expect(history.canRedo).toBe(true);
    redo();
    expect(look.scale).toBe(2);
  });

  it("undoes an edit that has not settled yet", () => {
    edit({ scale: 2 });
    undo();
    expect(look.scale).toBe(1);
    redo();
    expect(look.scale).toBe(2);
  });

  it("drops what was undone once something else is edited", () => {
    edit({ steps: ["A", "B"] });
    undo();
    edit({ steps: ["A", "C"] });
    expect(history.canRedo).toBe(false);
    undo();
    expect(look.steps).toEqual(["A"]);
  });

  it("makes a run of random chains one step", () => {
    edit({ randomCycleSeconds: 1, steps: ["B"] });
    edit({ steps: ["C"] });
    edit({ steps: ["D"] });
    undo();
    expect(look.steps).toEqual(["A"]);
  });

  it("keeps an edit made right after an undo as its own step", () => {
    edit({ steps: ["A", "B"] });
    edit({ scale: 2 });
    wait(1000);
    act(() => history.restoreHistory(-1));
    render();
    edit({ scale: 3 });
    wait(1000);
    expect(history.canRedo).toBe(false);
    undo();
    expect(look).toMatchObject({ steps: ["A", "B"], scale: 1 });
  });

  it("makes a mix edit its own step, and adds a mix made for a new chain to that chain's step", () => {
    const mix = (weight: number) =>
      act(() =>
        setGlobalAudioVizModulation("chain", {
          connections: [{ metric: "bass", target: "A:scale", weight }],
          normalizedMetrics: [],
        }),
      );
    mix(0.5);
    act(() => vi.advanceTimersByTime(1000));
    expect(history.canUndo).toBe(true);
    undo();
    expect(history.canUndo).toBe(false);

    edit({ steps: ["A", "B"] });
    history.mixFollowsChainRef.current = true;
    mix(0.7);
    history.mixFollowsChainRef.current = false;
    // Still one step: the chain and its mix.
    undo();
    expect(look.steps).toEqual(["A"]);
    expect(history.canUndo).toBe(false);
    redo();
    expect(getGlobalAudioVizModulation("chain")?.connections[0]?.weight).toBe(0.7);
  });
});
