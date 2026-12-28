import { getAudioVizSnapshot, setShowSnapshot } from "utils/audioVizBridge";
import { restoreMixerSettings, updateMixerSettings } from "utils/mixerSettings";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const looks = vi.hoisted(() => ({
  flat: new Set<unknown>(),
  pickSlideshowLook: vi.fn(),
  selectFilter: vi.fn(),
  state: {} as Record<string, unknown>,
}));

vi.mock("utils/flatImage", () => ({ isFlatImage: (image: unknown) => looks.flat.has(image) }));
vi.mock("components/ChainList/randomLook", async (original) => ({
  ...(await original<typeof import("components/ChainList/randomLook")>()),
  pickSlideshowLook: looks.pickSlideshowLook,
}));
vi.mock("context/useFilter", () => ({
  useFilter: () => ({
    state: looks.state,
    actions: {
      selectFilter: looks.selectFilter,
      chainAdd: vi.fn(),
      setRandomCycleSeconds: vi.fn(),
    },
  }),
}));

import { useChainEditor } from "components/ChainList/useChainEditor";
import * as preview from "utils/renderPreview";
import { SlideshowPreview } from "components/Shell/SlideshowPreview";
import { initialState } from "reducers/filters";
import { dispatchScreensaverCycleSeconds } from "utils/randomCycleBridge";

const canvas = () => document.createElement("canvas");
let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  looks.flat.clear();
  looks.selectFilter.mockReset();
  looks.pickSlideshowLook.mockReset().mockImplementation(() => []);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    dispatchScreensaverCycleSeconds(null);
    root.unmount();
    setShowSnapshot(null);
    restoreMixerSettings(null);
  });
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const pass = (ms: number) => act(() => vi.advanceTimersByTime(ms));
/** Long enough for every retry, letting React render between them. */
const settle = () => {
  for (let i = 0; i < 5; i += 1) pass(400);
};

it("keeps the editor still during a show and waits for a signal when swapping on beats", () => {
  const Editor = ({ showing }: { showing: boolean }) => {
    useChainEditor(showing);
    return null;
  };
  looks.state = {
    ...initialState,
    inputImage: canvas(),
    outputImage: canvas(),
    randomCycleSeconds: 1,
  };
  updateMixerSettings({ synced: true, beats: "4" });
  act(() => root.render(<Editor showing={false} />));
  pass(3000);
  expect(looks.selectFilter).not.toHaveBeenCalled();
  act(() => root.render(<Editor showing />));
  act(() =>
    setShowSnapshot({
      ...getAudioVizSnapshot("chain"),
      enabled: true,
      status: "live",
      detectedBpm: 120,
    }),
  );
  pass(3000);
  expect(looks.selectFilter).not.toHaveBeenCalled();
  act(() => root.render(<Editor showing={false} />));
  pass(1900);
  expect(looks.selectFilter).not.toHaveBeenCalled();
  pass(200);
  expect(looks.selectFilter).toHaveBeenCalledTimes(1);
});

it("replaces blank slideshow looks a few times, without moving the next swap", () => {
  const Editor = () => {
    useChainEditor();
    return null;
  };
  const show = (output: HTMLCanvasElement) => {
    looks.state = { ...initialState, inputImage: input, outputImage: output };
    act(() => root.render(<Editor />));
  };
  const blank = () => {
    const output = canvas();
    looks.flat.add(output);
    show(output);
  };
  const input = canvas();
  show(canvas());
  act(() => dispatchScreensaverCycleSeconds(10));
  pass(10_100);
  expect(looks.selectFilter).toHaveBeenCalledTimes(1);

  for (const swaps of [2, 3, 4, 4]) {
    blank();
    pass(500);
    expect(looks.selectFilter).toHaveBeenCalledTimes(swaps);
  }
  // Ten seconds after the first swap, not after the last replacement.
  pass(8_200);
  expect(looks.selectFilter).toHaveBeenCalledTimes(5);

  // A look that shows something stays.
  show(canvas());
  pass(1_000);
  expect(looks.selectFilter).toHaveBeenCalledTimes(5);
});

it("replaces blank looks in the preview, but not when the picture itself is blank", () => {
  const source = canvas();
  const swap = { synced: false, setSynced: vi.fn(), beats: "4", setBeats: vi.fn() };
  const render = () =>
    act(() =>
      root.render(
        <SlideshowPreview
          source={source}
          video={null}
          looks={{ seconds: "10", swap }}
          videos={null}
          mix={null}
        />,
      ),
    );
  render();
  const first = looks.pickSlideshowLook.mock.calls.length;
  looks.flat.add(container.querySelector("canvas"));
  settle();
  expect(looks.pickSlideshowLook).toHaveBeenCalledTimes(first + 3);

  looks.flat.add(source);
  const settled = looks.pickSlideshowLook.mock.calls.length;
  act(() =>
    Array.from(container.querySelectorAll("button"))
      .find((button) => button.textContent === "Next look")!
      .click(),
  );
  settle();
  expect(looks.pickSlideshowLook).toHaveBeenCalledTimes(settled + 1);
});

it("shows slow preview frames even when the look interval is shorter than the worker render", async () => {
  const first = Promise.withResolvers<HTMLCanvasElement>();
  const second = Promise.withResolvers<HTMLCanvasElement>();
  const render = vi
    .spyOn(preview, "renderPreview")
    .mockReturnValueOnce(first.promise)
    .mockReturnValue(second.promise);
  const swap = { synced: false, setSynced: vi.fn(), beats: "4", setBeats: vi.fn() };
  try {
    act(() =>
      root.render(
        <SlideshowPreview
          source={canvas()}
          video={null}
          looks={{ seconds: "0.5", swap }}
          videos={null}
          mix={null}
        />,
      ),
    );
    const shown = container.querySelector("canvas")!;
    const finish = async (work: typeof first, width: number) => {
      const result = canvas();
      result.width = width;
      await act(async () => {
        work.resolve(result);
        await work.promise;
      });
      expect(shown.width).toBe(width);
    };
    pass(2000);
    await finish(first, 120);
    expect(render).toHaveBeenCalledOnce();
    pass(550);
    expect(render).toHaveBeenCalledTimes(2);
    pass(1100);
    await finish(second, 140);
    expect(render).toHaveBeenCalledTimes(2);
  } finally {
    render.mockRestore();
  }
});

it("holds the displayed preview when paused, including late animated frames, and draws the next look on request", async () => {
  const source = canvas();
  const result = canvas();
  result.width = 125;
  const late = Promise.withResolvers<HTMLCanvasElement>();
  const render = vi
    .spyOn(preview, "renderPreview")
    .mockReturnValueOnce(result)
    .mockReturnValueOnce(late.promise)
    .mockReturnValue(canvas());
  const swap = { synced: false, setSynced: vi.fn(), beats: "4", setBeats: vi.fn() };
  const click = (name: string) =>
    act(() =>
      Array.from(container.querySelectorAll("button"))
        .find((button) => button.textContent === name)!
        .click(),
    );
  try {
    looks.pickSlideshowLook.mockReturnValue([{ displayName: "After-image", filter: {} }]);
    act(() =>
      root.render(
        <SlideshowPreview
          source={source}
          video={null}
          looks={{ seconds: "10", swap }}
          videos={null}
          mix={null}
        />,
      ),
    );
    const shown = container.querySelector("canvas")!;
    pass(150);
    expect(shown.width).toBe(125);
    expect(render).toHaveBeenCalledTimes(2);
    click("Pause");
    await act(async () => {
      late.resolve(canvas());
      await late.promise;
    });
    pass(20000);
    expect(shown.width).toBe(125);
    click("Next look");
    expect(shown.width).toBe(300);
  } finally {
    render.mockRestore();
  }
});
