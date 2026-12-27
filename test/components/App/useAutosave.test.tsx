import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { useAutosave } from "components/App/useAutosave";
import { serializeStateJson } from "context/serializeState";
import { initialState } from "reducers/filters";
import { setGlobalAudioVizModulation } from "utils/audioVizBridge";
import { putLayerImage } from "utils/layerImages";
import { readProjectFile } from "utils/projectFile";
import { keepDrawing, readDrawing, setDrawingOfTab } from "utils/drawings";

vi.mock("utils/drawings", async (original) => ({
  ...(await original<typeof import("utils/drawings")>()),
  readDrawing: vi.fn(),
  keepDrawing: vi.fn(async ({ id }) => id),
}));

it("keeps changes made only to a drawing's mixer, including clearing the mix", async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  const root = createRoot(document.createElement("div"));
  const state = {
    ...initialState,
    inputImage: document.createElement("canvas"),
    layers: [{ kind: "paint" as const, id: "ink", x: 0, y: 0, strokes: [] }],
  };
  const props = {
    state,
    actionsRef: {
      current: { exportState: (now: typeof state) => serializeStateJson(now, true, true) },
    },
    outputCanvasRef: { current: null },
    filename: "art",
    pausedRef: { current: false },
    openingRef: { current: { turn: 0, busy: 0 } },
  } as unknown as Parameters<typeof useAutosave>[0];
  const Probe = () => {
    useAutosave(props);
    return null;
  };
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((cb) => cb(new Blob(["png"])));
  const flush = () =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(1100);
    });
  const saved = () => JSON.parse(vi.mocked(keepDrawing).mock.calls.at(-1)![0].project);
  try {
    act(() => root.render(<Probe />));
    await flush();
    expect(saved().av).toBeUndefined();
    const target = state.chain[0].id + ":amount";
    act(() =>
      setGlobalAudioVizModulation("chain", {
        connections: [{ metric: "bass", target, weight: 1 }],
      }),
    );
    await flush();
    expect(saved().av?.chain.m.c[0].o).toBe(target);
    act(() => setGlobalAudioVizModulation("chain", null));
    await flush();
    expect(saved().av).toBeUndefined();
  } finally {
    act(() => root.unmount());
    setGlobalAudioVizModulation("chain", null);
    vi.restoreAllMocks();
    vi.useRealTimers();
  }
});

it.each(["source", "layer"])(
  "preserves the last good drawing and retries a failed %s encoding",
  async (part) => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const root = createRoot(document.createElement("div"));
    vi.mocked(keepDrawing).mockClear();
    const image = putLayerImage(document.createElement("canvas"));
    const props = {
      state: {
        ...initialState,
        inputImage: document.createElement("canvas"),
        layers: [{ kind: "image", id: "a", image }],
      },
      actionsRef: { current: { exportState: () => JSON.stringify({ v: 2, chain: [] }) } },
      outputCanvasRef: { current: null },
      filename: "art",
      pausedRef: { current: false },
      openingRef: { current: { turn: 0, busy: 0 } },
    } as unknown as Parameters<typeof useAutosave>[0];
    let drawings!: ReturnType<typeof useAutosave>;
    const Probe = () => {
      drawings = useAutosave(props);
      return null;
    };
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    let fail = true;
    let calls = 0;
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((cb) => {
      const isSource = calls++ === 0;
      cb(fail && (part === "source" ? isSource : !isSource) ? null : new Blob(["png"]));
    });
    try {
      act(() => root.render(<Probe />));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });
      expect(keepDrawing).not.toHaveBeenCalled();
      expect(drawings.failed).toBe(true);
      fail = false;
      await expect(drawings.projectFile()).resolves.toMatchObject({ file: expect.any(Blob) });
    } finally {
      act(() => root.unmount());
      vi.restoreAllMocks();
      vi.useRealTimers();
    }
  },
);

it.each(["missing", "corrupt"])(
  "restores a drawing with a %s stamp and saves later edits and the remaining images",
  async (damage) => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    vi.useFakeTimers();
    const root = createRoot(document.createElement("div"));
    const image = crypto.randomUUID();
    const stamp = crypto.randomUUID();
    const good = new Blob(["picture"], { type: "image/png" });
    const broken = new Blob(["broken"]);
    const layers = [
      { kind: "image", id: "ok", image },
      { kind: "paint", id: "ink", strokes: [{ kind: "stamp", image: stamp, points: [0, 0] }] },
    ];
    const project = JSON.stringify({ v: 2, chain: [], y: layers });
    setDrawingOfTab("restored");
    vi.mocked(readDrawing).mockResolvedValue({
      id: "restored",
      href: window.location.href,
      saved: 1,
      name: "art",
      scale: 1,
      outputScale: 1,
      project,
      source: good,
      thumbnail: null,
      images: { [image]: good, ...(damage === "corrupt" ? { [stamp]: broken } : {}) },
    });
    vi.mocked(keepDrawing).mockClear();
    vi.stubGlobal("createImageBitmap", async (file: Blob) => {
      if (file === broken) throw new DOMException("Broken image", "InvalidStateError");
      return Object.assign(document.createElement("canvas"), { close: vi.fn() });
    });
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((cb) => cb(good));
    const actions = {
      importState: vi.fn(),
      setScale: vi.fn(),
      setOutputScale: vi.fn(),
      exportState: (state: typeof initialState) =>
        JSON.stringify({ v: 2, chain: [], y: state.layers }),
    };
    const props = {
      state: { ...initialState, inputImage: null },
      actionsRef: { current: actions },
      outputCanvasRef: { current: null },
      filename: "art",
      pausedRef: { current: false },
      openingRef: { current: { turn: 0, busy: 0 } },
      openFile: vi.fn(),
      forgetHistory: vi.fn(),
    } as unknown as Parameters<typeof useAutosave>[0];
    let drawings!: ReturnType<typeof useAutosave>;
    const Probe = () => {
      drawings = useAutosave(props);
      return null;
    };
    try {
      act(() => root.render(<Probe />));
      await act(async () => {
        expect(await drawings.restoreAtStart()).toBe(true);
      });
      expect(actions.importState).toHaveBeenCalledWith(project, "project");
      const edited = [...layers, { id: "later", kind: "paint", strokes: [] }];
      props.state = {
        ...initialState,
        inputImage: document.createElement("canvas"),
        layers: edited as never,
      };
      act(() => root.render(<Probe />));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1100);
      });
      expect(keepDrawing).toHaveBeenCalledOnce();
      const saved = vi.mocked(keepDrawing).mock.calls[0][0];
      expect(JSON.parse(saved.project).y).toEqual(edited);
      expect(saved.images).toEqual({ [image]: good });
      const packed = await drawings.projectFile();
      const {
        drawings: [reopened],
      } = await readProjectFile(new File([packed.file], "art.ditherer"));
      expect(JSON.parse(reopened.project).y).toEqual(edited);
      expect(Object.keys(reopened.images)).toEqual([image]);
      expect(drawings.missingImages).toBe(true);
    } finally {
      act(() => root.unmount());
      setDrawingOfTab(null);
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  },
);
