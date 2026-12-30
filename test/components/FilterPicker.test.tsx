import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomStubs } from "../ui/domStubs";

const mocks = vi.hoisted(() => ({
  glAvailable: vi.fn(() => true),
  filterList: [
    ["Alpha Glow", "Stylize", "Bright bloom", { requiresGL: true }],
    ["Beta Motion", "Glitch", "Moving trails", { temporal: true }],
    ["Gamma", "Color", "Tone curve", {}],
  ].map(([displayName, category, description, flags]) => ({
    id: String(displayName).toLowerCase().replace(" ", "-"),
    displayName,
    category,
    description,
    filter: { name: displayName, optionTypes: {}, defaults: {}, ...(flags as object) },
  })),
}));

vi.mock("@gyng/ditherer-filters", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@gyng/ditherer-filters")>()),
  glAvailable: mocks.glAvailable,
  filterList: mocks.filterList,
}));

import { FilterPicker } from "components/FilterPicker";

const RECENTS_KEY = "ditherer-filter-recents";

let container: HTMLDivElement;
let root: Root;
const onSelect = vi.fn();

beforeAll(installDomStubs);

beforeEach(() => {
  localStorage.clear();
  onSelect.mockClear();
  mocks.glAvailable.mockReturnValue(true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

const open = (currentValue?: string) => {
  act(() =>
    root.render(
      <FilterPicker
        label="Add a filter"
        onSelect={onSelect}
        currentValue={currentValue}
        trigger={<button type="button">Add</button>}
      />,
    ),
  );
  act(() => container.querySelector("button")!.click());
};
const picker = () => document.querySelector('[role="dialog"][aria-label="Add a filter"]');
const items = () => [...document.querySelectorAll<HTMLElement>("[cmdk-item]")];
const item = (name: string) => items().find((element) => element.textContent!.startsWith(name))!;
const group = (heading: string) =>
  [...document.querySelectorAll("[cmdk-group]")].find(
    (element) => element.querySelector("[cmdk-group-heading]")?.textContent === heading,
  );
const search = (value: string) =>
  act(() => {
    const input = document.querySelector<HTMLInputElement>('[role="combobox"]')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });

describe("FilterPicker", () => {
  it("finds a filter by intent, selects it, closes, and remembers it", () => {
    localStorage.setItem(RECENTS_KEY, "not-json");
    open();
    // "artistic" is in no name or description: it comes from the Stylize category's keywords.
    search("artistic");
    expect(items().map((element) => element.textContent)).toEqual(["Alpha GlowStylize"]);
    act(() => item("Alpha Glow").click());
    expect(onSelect).toHaveBeenCalledExactlyOnceWith({
      displayName: "Alpha Glow",
      filter: mocks.filterList[0].filter,
    });
    expect(picker()).toBeNull();
    expect(JSON.parse(localStorage.getItem(RECENTS_KEY)!)).toEqual(["alpha-glow"]);
  });

  it("lists favorites first, and a star adds one without choosing it", () => {
    localStorage.setItem("ditherer-filter-favorites", JSON.stringify(["Gamma", "Gone"]));
    open();
    expect(group("Favorites")?.querySelectorAll("[cmdk-item]")).toHaveLength(1);
    act(() => item("Beta Motion").querySelector<HTMLElement>('[data-part="favorite"]')!.click());
    expect(onSelect).not.toHaveBeenCalled();
    expect(picker()).not.toBeNull();
    expect(JSON.parse(localStorage.getItem("ditherer-filter-favorites")!)).toEqual([
      "gamma",
      "Gone",
      "beta-motion",
    ]);
    // The rows stay where they are until it opens again.
    expect(group("Favorites")?.querySelectorAll("[cmdk-item]")).toHaveLength(1);

    search("alpha");
    act(() => {
      document.querySelector('[role="combobox"]')!.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    expect(document.querySelector('[aria-live="polite"]')?.textContent).toBe(
      "Alpha Glow is a favorite.",
    );
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("narrows to a category, and still finds what is in others", () => {
    open();
    const chip = [...document.querySelectorAll<HTMLElement>("[aria-pressed]")].find(
      (element) => element.textContent === "Color",
    )!;
    act(() => chip.click());
    expect(items().map((element) => element.textContent)).toEqual(["Gamma"]);
    search("alpha");
    expect(group("In other categories")?.textContent).toContain("Alpha Glow");
    search("");
    const all = [...document.querySelectorAll<HTMLElement>("[aria-pressed]")].find(
      (element) => element.textContent === "All",
    )!;
    expect(all.getAttribute("aria-pressed")).toBe("false");
    act(() => all.click());
    expect(all.getAttribute("aria-pressed")).toBe("true");
    expect(chip.getAttribute("aria-pressed")).toBe("false");
    expect(items().length).toBeGreaterThan(1);
  });

  it("says when nothing matches", () => {
    open();
    search("does-not-exist");
    expect(items()).toEqual([]);
    expect(document.querySelector('[role="status"]')?.textContent).toContain("does-not-exist");
  });

  it("lists each stored recent once, leaving out names it does not know", () => {
    open();
    expect(group("Recent")).toBeUndefined();
    act(() => container.querySelector("button")!.click());
    // Another picker may have written these since this one was mounted.
    localStorage.setItem(RECENTS_KEY, JSON.stringify(["gamma", "Gamma", 4, "gone", "Beta Motion"]));
    open();
    expect(
      [...group("Recent")!.querySelectorAll("[cmdk-item]")].map((element) => element.textContent),
    ).toEqual(["GammaColor", "Beta MotionGlitch"]);
  });

  it("neither offers nor randomly picks WebGL2 filters where it is missing", () => {
    mocks.glAvailable.mockReturnValue(false);
    vi.spyOn(Math, "random").mockReturnValue(0);
    open();
    expect(item("Alpha Glow").textContent).toContain("Needs WebGL2");
    act(() => item("Alpha Glow").click());
    expect(onSelect).not.toHaveBeenCalled();
    act(() => item("Random filter").click());
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ displayName: "Beta Motion" }),
    );
  });

  it("marks the filter being replaced, and opens when that filter is unknown", () => {
    open("Gamma");
    expect(item("Gamma").textContent).toBe("GammaCurrent");
    act(() => container.querySelector("button")!.click());
    open("Unknown");
    expect(picker()).not.toBeNull();
    expect(document.body.textContent).not.toContain("Current");
    expect(onSelect).not.toHaveBeenCalled();
  });
});

it("keeps focus in a second picker opened before the first returns focus", () => {
  vi.useFakeTimers();
  try {
    const show = (active: string) =>
      act(() =>
        root.render(
          <>
            {["First", "Second"].map((label) => (
              <FilterPicker
                key={label}
                label={label}
                anchor={<button type="button">{label}</button>}
                onSelect={onSelect}
                open={active === label}
                onOpenChange={() => {}}
                restoreFocus={() => container.querySelector("button")}
              />
            ))}
          </>,
        ),
      );
    show("First");
    show("Second");
    const next = document.querySelector<HTMLInputElement>(
      '[aria-label="Second"] [role="combobox"]',
    )!;
    expect(document.activeElement).toBe(next);
    act(() => vi.runOnlyPendingTimers());
    expect(document.activeElement).toBe(next);
  } finally {
    vi.useRealTimers();
  }
});
