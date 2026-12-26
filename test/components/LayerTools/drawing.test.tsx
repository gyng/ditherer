import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { useFrames } from "components/LayerTools/useFrames";
import { useLayerTools } from "components/LayerTools/useLayerTools";
import { initialState } from "reducers/filters";

const actions = { setLayers: vi.fn(), setAnimation: vi.fn() };
let state = initialState;
vi.mock("context/useFilter", () => ({
  useFilter: () => ({ actions, state }),
  useCalmFilter: () => ({ actions, state }),
}));

let frames: ReturnType<typeof useFrames>;
let tools: ReturnType<typeof useLayerTools>;
const Probe = () => {
  frames = useFrames();
  tools = useLayerTools(state.inputImage, vi.fn());
  return null;
};
const mount = () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(document.createElement("div"));
  const render = () => act(() => root.render(<Probe />));
  render();
  return { render, close: () => act(() => root.unmount()) };
};
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("keeps the visible frame when ending an animation during playback", () => {
  state = {
    ...initialState,
    animation: { frames: 2, fps: 8 },
    frame: 0,
    playingFrame: 1,
    layers: [0, 1].map((frame) => ({
      kind: "paint",
      id: String(frame),
      x: 0,
      y: 0,
      frame,
      strokes: [],
    })),
  };
  const view = mount();
  try {
    frames.end();
    expect(actions.setAnimation).toHaveBeenCalledWith(
      null,
      [expect.objectContaining({ id: "1" })],
      0,
    );
  } finally {
    view.close();
  }
});

it("does not paste a layer onto another picture that opened while decoding", async () => {
  state = { ...initialState, inputImage: document.createElement("canvas") };
  const view = mount();
  const decoded = Promise.withResolvers<ImageBitmap>();
  vi.stubGlobal("createImageBitmap", () => decoded.promise);
  try {
    const adding = tools.addImage(new Blob());
    state = { ...state, inputImage: document.createElement("canvas") };
    view.render();
    const close = vi.fn();
    decoded.resolve(
      Object.assign(document.createElement("canvas"), { close }) as unknown as ImageBitmap,
    );
    await act(async () => {
      await adding.catch(() => {});
    });
    expect(actions.setLayers).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledOnce();
  } finally {
    view.close();
  }
});
