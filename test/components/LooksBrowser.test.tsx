import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { filterList, hasTemporalBehavior } from "@gyng/ditherer-filters";
import { CHAIN_PRESETS } from "components/ChainList/presets";
import LooksBrowser from "components/LooksBrowser";
import { previewSteps, savedLookItems } from "components/LooksBrowser/items";
import { installDomStubs } from "../ui/domStubs";

// Without WebGL2, most looks would be blocked.
vi.mock("@gyng/ditherer-filters", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@gyng/ditherer-filters")>()),
  glAvailable: () => true,
}));
vi.mock("context/useFilter", () => ({ useCalmFilter: () => ({ state: {}, actions: {} }) }));
vi.mock("components/ChainList/Thumbnail", () => ({ default: () => null }));

let container: HTMLDivElement;
let root: Root;
const callbacks = {
  onClose: vi.fn(),
  onLoadPreset: vi.fn(),
  onAddFilter: vi.fn(),
  onLoadSaved: vi.fn(),
  onDeleteSaved: vi.fn(),
};

const render = (props: Record<string, unknown> = {}) =>
  act(() => root.render(<LooksBrowser {...callbacks} savedChains={[]} {...props} />));

const options = () => [...document.querySelectorAll<HTMLElement>('[role="option"]')];
const names = () => options().map((option) => option.textContent);
const button = (label: string) =>
  [...document.querySelectorAll("button")].find((element) => element.textContent === label)!;
const click = (element: HTMLElement) => act(() => element.click());
const press = (element: HTMLElement, key: string) =>
  act(() => element.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })));

beforeAll(installDomStubs);

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  Object.defineProperty(HTMLElement.prototype, "scrollTo", { configurable: true, value: vi.fn() });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("LooksBrowser", () => {
  it("lists the looks that contain a searched filter", () => {
    const filter = CHAIN_PRESETS[0].filters[0].name;
    render({ initialQuery: filter });

    const using = CHAIN_PRESETS.filter((preset) =>
      preset.filters.some((step) => step.name === filter),
    );
    expect(names()).toEqual(expect.arrayContaining(using.map((preset) => preset.name)));
    expect(names().length).toBeLessThan(CHAIN_PRESETS.length);
  });

  it("previews a saved chain with its strength, and as its keyframes start", () => {
    const stateJson = JSON.stringify({
      v: 2,
      l: false,
      g: true,
      chain: [
        { n: "Invert", x: { strength: 0.2 } },
        {
          n: "Invert",
          k: {
            "@strength": [
              { t: 0, v: 0.4 },
              { t: 2, v: 1 },
            ],
          },
        },
      ],
    });
    const [item] = savedLookItems([{ name: "Weak", stateJson }]);
    expect(item.colors).toMatchObject({ linearize: false, convertGrayscale: true });
    expect(previewSteps(item).map((step) => step.mix?.strength)).toEqual([0.2, 0.4]);
  });

  it("applies the look reached with the arrow keys and closes", () => {
    render();
    options()[0].focus();
    press(options()[0], "ArrowRight");
    expect(document.activeElement).toBe(options()[1]);
    expect(options()[1].getAttribute("aria-selected")).toBe("true");

    press(options()[1], "Enter");
    expect(callbacks.onLoadPreset).toHaveBeenCalledWith(CHAIN_PRESETS[1]);
    expect(callbacks.onClose).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])("previews the new Glitch pick and keeps edits (video %s)", (video) => {
    render({
      initialView: "filters",
      initialQuery: "Glitch",
      previewVideo: video ? document.createElement("video") : null,
    });
    click(options().find((item) => item.textContent === "Glitch")!);
    expect(document.querySelector('[role="combobox"][aria-label="Format"]')?.textContent).toContain(
      video ? "BMP" : "JPEG",
    );
    click(document.querySelector<HTMLElement>('[role="switch"][aria-label="Scramble data"]')!);
    click(button("Add to chain"));
    expect(callbacks.onAddFilter.mock.calls[0][0].filter.options.errSubstitute).toBe(video);
  });

  it("adds a filter with the options tried in the preview", () => {
    render({ initialView: "filters", initialQuery: "False Floyd-Steinberg" });
    click(document.querySelector<HTMLElement>('[role="switch"][aria-label="Serpentine"]')!);
    click(button("Add to chain"));

    const [entry, chosen] = callbacks.onAddFilter.mock.calls[0];
    expect(entry.displayName).toBe("False Floyd-Steinberg");
    expect(chosen.serpentine).toBe(!entry.filter.defaults.serpentine);
    expect(entry.filter.options).toEqual(chosen);
  });

  it("searches filters by description and tag, and offers the other view when empty", () => {
    render({ initialView: "filters", initialQuery: "temporal" });
    expect(names()).toEqual(
      expect.arrayContaining(
        filterList.filter(hasTemporalBehavior).map((entry) => entry.displayName),
      ),
    );

    act(() => root.unmount());
    root = createRoot(container);
    const look = CHAIN_PRESETS[0].name;
    render({ initialView: "filters", initialQuery: look });
    expect(document.querySelector('[role="status"]')!.textContent).toBe(
      `No filters match “${look}”.`,
    );
    click(button("Show 1 matching look"));
    expect(names()).toEqual([look]);
  });

  it("remembers favorite filters under their own category", () => {
    render({ initialView: "filters", initialQuery: "False Floyd-Steinberg" });
    click(button("Favorite"));
    click(button("Favorites"));
    expect(names()).toEqual(["False Floyd-Steinberg"]);
  });

  it("keeps favorite looks apart from filters, and from saved looks of the same name", () => {
    render({ savedChains: [{ name: "Amber Terminal", stateJson: "not json" }] });
    click(button("Favorites"));
    expect(names()).toEqual([]);
    click(button("Saved"));
    click(button("Favorite"));
    click(button("Favorites"));
    expect(names()).toEqual(["Amber Terminal"]);
    expect(JSON.parse(localStorage.getItem("ditherer-look-favorites")!)).toEqual([
      "saved:Amber Terminal",
    ]);
  });

  it("loads a saved chain and confirms before deleting it", () => {
    render({ savedChains: [{ name: "Mine", stateJson: "not json" }] });
    click(button("Saved"));
    expect(names()).toEqual(["Mine"]);

    click(button("Delete"));
    expect(callbacks.onDeleteSaved).not.toHaveBeenCalled();
    click(button("Delete for good"));
    expect(callbacks.onDeleteSaved).toHaveBeenCalledWith("Mine");

    click(button("Use look"));
    expect(callbacks.onLoadSaved).toHaveBeenCalledWith("Mine");
  });
});
