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
