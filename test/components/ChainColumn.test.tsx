import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { filterIndex, filterList } from "@gyng/ditherer-filters";
import { useChainEditor, type ChainEditor } from "components/ChainList/useChainEditor";
import { ChainColumn } from "components/ChainColumn";
import { CHAIN_PRESETS, findPreset } from "components/ChainList/presets";
import { favoriteFilters, favoriteLooks } from "components/favorites";
import { FilterProvider } from "context/FilterContext";
import type { StepTime } from "reducers/filters";
import { installDomStubs } from "../ui/domStubs";

installDomStubs();

let container: HTMLDivElement;
let root: Root;
let editor: ChainEditor;
const onOpenAudio = vi.fn();
const onFindLooks = vi.fn();
let timings: StepTime[] | null = null;

const Harness = () => {
  editor = useChainEditor();
  return (
    <ChainColumn
      workspace={{ compact: false, numbers: false, eyes: false }}
      pickerRef={{ current: null }}
      editor={editor}
      onOpenAudio={onOpenAudio}
      onFindLooks={onFindLooks}
      onSaveLook={() => {}}
      stepTimes={timings}
      showTimings={timings !== null}
      showPictures={false}
      onShowPictures={() => {}}
      slowStep={{ id: null, ms: 0 }}
      autoResolutions={{}}
    />
  );
};

const choice = (name: string) => {
  const entry = filterList.find((candidate) => candidate.displayName === name)!;
  return { displayName: name, filter: entry.filter };
};
const names = () => editor.chain.map((entry) => entry.displayName);
const row = (name: string) =>
  [...container.querySelectorAll<HTMLButtonElement>("ol button[data-open]")].find(
    (button) => button.textContent?.replace(/, off$/, "") === name,
  )!;
const press = (element: HTMLElement, key: string, altKey = false) =>
  act(() => {
    element.focus();
    element.dispatchEvent(
      new KeyboardEvent("keydown", { key, altKey, bubbles: true, cancelable: true }),
    );
  });

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // jsdom has no layout, which Radix measures.
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  localStorage.clear();
  vi.clearAllMocks();
  timings = null;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() =>
    root.render(
      <FilterProvider>
        <Harness />
      </FilterProvider>,
    ),
  );
  act(() => editor.clear());
  act(() => editor.add(choice("Invert")));
  act(() => editor.add(choice("Grayscale")));
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("ChainColumn", () => {
  it("reorders, toggles and removes from the keyboard, keeping focus in the list", () => {
    press(row("Grayscale"), "ArrowUp", true);
    expect(names()).toEqual(["Grayscale", "Invert"]);
    expect(document.activeElement).toBe(row("Grayscale"));
    expect(container.querySelector("[aria-live]")?.textContent).toBe("Grayscale moved to 1 of 2.");

    press(row("Grayscale"), " ");
    expect(editor.chain[0].enabled).toBe(false);
    expect(row("Grayscale").textContent).toBe("Grayscale, off");

    press(row("Grayscale"), "Delete");
    expect(names()).toEqual(["Invert"]);
    expect(document.activeElement).toBe(row("Invert"));

    press(row("Invert"), "Delete");
    expect(editor.isEmpty).toBe(true);
    expect(container.textContent).toContain("No filters yet.");
    expect(document.activeElement?.textContent).toBe("Add");
  });

  const settings = () =>
    [...container.querySelectorAll('[role="group"]')].map((group) =>
      group.getAttribute("aria-label"),
    );

  it("opens one row at a time and can hide its settings", () => {
    expect(settings()).toEqual(["Grayscale settings"]);
    act(() => row("Invert").click());
    expect(settings()).toEqual(["Invert settings"]);
    act(() => container.querySelectorAll<HTMLElement>('li button[aria-hidden="true"]')[0].click());
    expect(settings()).toEqual([]);
  });

  it("turns a filter off and on with its eye, open or not", () => {
    const eye = (label: string) =>
      container.querySelector<HTMLElement>(`[aria-label="${label} Invert"]`);
    act(() => eye("Turn off")!.click());
    expect(editor.chain.map(({ enabled }) => enabled)).toEqual([false, true]);
    expect(settings()).toEqual(["Grayscale settings"]);
    act(() => eye("Turn on")!.click());
    expect(editor.chain.map(({ enabled }) => enabled)).toEqual([true, true]);
  });

  it("opens the filter list from the open row's name", () => {
    act(() => row("Grayscale").click());
    expect(document.querySelector('[role="dialog"][aria-label="Replace Grayscale"]')).toBeTruthy();
  });

  it("finds looks using the open filter", () => {
    const more = container.querySelector<HTMLElement>('[aria-label="More actions for Grayscale"]')!;
    press(more, "Enter");
    const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
      (candidate) => candidate.textContent === "Find looks using this",
    )!;
    act(() => item.click());
    expect(onFindLooks).toHaveBeenCalledWith("Grayscale");
  });

  it("stops adding at the limit and says why", () => {
    act(() => {
      for (let i = names().length; i < editor.maxLength; i++) editor.add(choice("Invert"));
    });
    expect(editor.isFull).toBe(true);
    const add = [...container.querySelectorAll("button")].find((b) => b.textContent === "Add")!;
    expect(add.disabled).toBe(true);
    expect(document.getElementById(add.getAttribute("aria-describedby")!)?.textContent).toContain(
      "16 filters",
    );
  });
});

it("times the filters that are on, skipping those that are off", () => {
  act(() => editor.add(choice("Bloom")));
  act(() => editor.add(choice("Invert")));
  const [first, off, last] = editor.chain;
  timings = [
    { id: first.id, name: first.displayName, ms: 12.4, backend: "WASM (rgb)" },
    { id: last.id, name: last.displayName, ms: 3, backend: "WebGL2 (one pass)" },
  ];
  act(() => editor.toggle(off.id));
  const rows = Array.from(container.querySelectorAll('[data-part="step"]'), (r) => r.textContent);
  expect(rows[0]).toContain("12 ms WASM");
  expect(rows[1]).not.toContain("ms");
  expect(rows[2]).toContain("3 ms GL");
});

it("identifies a WebGPU group and keeps a JS fallback separate from its explanation", () => {
  act(() => editor.add(choice("Invert")));
  act(() => editor.add(choice("Grayscale")));
  act(() => editor.add(choice("Bloom")));
  const [first, grouped, fallback, off] = editor.chain;
  timings = [
    { id: first.id, name: first.displayName, ms: 4, backend: "WebGPU" },
    { id: grouped.id, name: grouped.displayName, ms: 0, backend: "Fused" },
    { id: fallback.id, name: fallback.displayName, ms: 2, backend: "JS (no WASM or WebGL2)" },
  ];
  act(() => editor.toggle(off.id));
  const rows = Array.from(container.querySelectorAll('[data-part="step"]'), (r) => r.textContent);
  expect(rows[0]).toContain("4 ms WebGPU");
  expect(rows[1]).toContain("Grouped");
  expect(rows[1]).not.toContain("ms");
  expect(rows[2]).toContain("2 ms JS");
});

describe("useChainEditor", () => {
  it("replaces the placeholder when adding to an empty chain", () => {
    act(() => editor.clear());
    expect(editor.isEmpty).toBe(true);
    act(() => editor.toggle(editor.chain[0].id));
    act(() => editor.add({ displayName: "Invert", filter: filterIndex.Invert }));
    expect(names()).toEqual(["Invert"]);
    expect(editor.chain[0].enabled).toBe(true);
  });

  it("round-trips a saved chain through storage", () => {
    act(() => void editor.saveChain("  Mine "));
    expect(editor.savedChains.map((saved) => saved.name)).toEqual(["Mine"]);
    act(() => editor.clear());
    act(() => editor.loadSavedChain("Mine"));
    expect(names()).toEqual(["Invert", "Grayscale"]);
    expect(editor.loadedSavedChain?.name).toBe("Mine");
    act(() => editor.deleteSavedChain("Mine"));
    expect(editor.savedChains).toEqual([]);
    expect(editor.saveChain("  ")).toBe(false);
  });

  it("sets and stops the random cycle, rejecting invalid periods", () => {
    act(() => void editor.setCycleSeconds(4));
    expect(editor.cycleSeconds).toBe(4);
    expect(editor.setCycleSeconds(Number.NaN)).toBe(false);
    expect(editor.setCycleSeconds(-1)).toBe(false);
    expect(editor.cycleSeconds).toBe(4);
    act(() => void editor.setCycleSeconds(0));
    expect(editor.cycleSeconds).toBeNull();
  });

  it("loads a look with the strength of its filters", () => {
    const filters = [
      { name: "Invert", mix: { strength: 0.4 } },
      { name: "Grayscale" },
      { name: "Sharpen", mix: { strength: 0.5 } },
    ];
    act(() => editor.loadPreset({ name: "Weak", desc: "", category: "Glitch", filters }));
    expect(editor.chain.map(({ mix }) => mix?.strength)).toEqual([0.4, undefined, 0.5]);
  });

  it("offers favorites first in an empty chain, then other looks and filters", () => {
    act(() => editor.clear());
    const starters = () => [
      ...container.querySelectorAll<HTMLButtonElement>('button:has([data-loaded="true"])'),
    ];
    const offered = () => starters().map((button) => button.textContent!);
    // Some filters share their name with a look. Only looks have an icon before it.
    const looksOffered = () =>
      starters().filter((button) => button.querySelector('[data-icon="look"]'));
    // There is no WebGL2 here, so nothing that needs it may be offered.
    const works = (names: string[]) =>
      names.every((name) => !filterList.find((e) => e?.displayName === name)?.filter.requiresGL);
    const stepsOf = (name: string) =>
      CHAIN_PRESETS.find((preset) => preset.name === name)?.filters.map((step) => step.name);
    expect(starters()).toHaveLength(12);
    expect(looksOffered().length).toBeGreaterThan(0);
    expect(looksOffered().length).toBeLessThan(12);
    for (const button of starters()) {
      const name = button.textContent!;
      const steps = looksOffered().includes(button) ? stepsOf(name)! : [name];
      expect(works(steps), name).toBe(true);
    }

    const look = CHAIN_PRESETS.find((preset) => works(stepsOf(preset.name)!))!.name;
    const needsGL = CHAIN_PRESETS.find((preset) => !works(stepsOf(preset.name)!))!.name;
    act(() => {
      favoriteLooks.toggle("saved:Gone");
      favoriteLooks.toggle(`preset:${findPreset(look)!.id}`);
      favoriteLooks.toggle(`preset:${findPreset(needsGL)!.id}`);
      favoriteFilters.toggle("floyd-steinberg");
    });
    expect(offered().slice(0, 2)).toEqual([look, "Floyd-Steinberg"]);
    expect(starters()).toHaveLength(12);

    act(() => starters()[1].click());
    expect(names()).toEqual(["Floyd-Steinberg"]);
    expect(document.activeElement?.textContent).toContain("Floyd-Steinberg");
  });
});
