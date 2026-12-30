import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { Dissolve } from "components/Shell/Dissolve";
import reducer, { initialState } from "reducers/filters";

it("keeps an opening fade across video frames but clears it on the first adjusted frame", () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  const container = document.createElement("div");
  const root = createRoot(container);
  const draw = (chain: typeof initialState.chain, opened = 1) => {
    const image = { width: 24, height: 16 };
    act(() => {
      root.render(
        <>
          <canvas />
          <Dissolve opened={opened} image={image} chain={chain} look="Floyd-Steinberg" style={{}} />
        </>,
      );
    });
    return (container.lastElementChild as HTMLCanvasElement).width;
  };
  try {
    expect(draw(initialState.chain)).toBeGreaterThan(0);
    expect(draw(initialState.chain)).toBeGreaterThan(0);
    const adjusted = reducer(initialState, {
      type: "SET_FILTER_OPTION",
      optionName: "serpentine",
      value: !initialState.selected.filter.options.serpentine,
    });
    expect(draw(adjusted.chain)).toBe(0);
    expect(draw(adjusted.chain, 2)).toBeGreaterThan(0);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
