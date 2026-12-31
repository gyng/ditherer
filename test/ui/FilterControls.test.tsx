import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import nearest from "palettes/nearest";
import { optionTypes as orderedOptionTypes } from "filters/ordered";
import { THEMES, paletteList } from "@gyng/ditherer-filters";
import { FilterControls, type FilterControlsProps } from "@src/ui/controls";
import { choose, control, slide, toggle } from "../components/uiDrivers";
import { installDomStubs } from "./domStubs";

const context = vi.hoisted(() => ({ current: { state: {}, actions: {} } as unknown }));
vi.mock("context/useFilter", () => ({
  useFilter: () => context.current,
  useCalmFilter: () => context.current,
}));
// Two categories are enough to search; jsdom takes seconds to lay out the full catalog.
vi.mock("@gyng/ditherer-filters", async (importOriginal) => {
  const original = await importOriginal<typeof import("@gyng/ditherer-filters")>();
  return {
    ...original,

    THEME_CATEGORIES: Object.fromEntries(
      ["Home Computers", "Decades"].map((name) => [name, original.THEME_CATEGORIES[name]]),
    ),
  };
});

beforeAll(installDomStubs);

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  context.current = { state: {}, actions: {} };
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const render = (optionTypes: unknown, options: unknown, props: FilterControlsProps = {}) =>
  act(() =>
    root.render(
      <FilterControls
        optionTypes={optionTypes as never}
        options={options as never}
        onSetFilterOption={vi.fn()}
        onSetPaletteOption={vi.fn()}
        {...props}
      />,
    ),
  );

const labelled = <T extends HTMLElement>(label: string) =>
  document.querySelector<T>(`[aria-label="${label}"]`)!;
const button = (text: string) =>
  [...document.querySelectorAll("button")].find((element) => element.textContent === text)!;
const type = (element: HTMLInputElement | HTMLTextAreaElement, value: string) =>
  act(() => {
    const prototype = Object.getPrototypeOf(element);
    Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
const openMenu = (label: string) => press(labelled(label), "Enter");
const menuItem = (text: string) =>
  [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
    (element) => element.textContent === text,
  )!;
const press = (element: HTMLElement, key: string) =>
  act(() => {
    element.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  });

describe("FilterControls", () => {
  // One test per kind: together they outlast the time limit on a busy machine.
  const renderOption = (name: string, optionType: unknown, value?: unknown) => {
    const onSetFilterOption = vi.fn();
    render({ [name]: optionType }, value === undefined ? {} : { [name]: value }, {
      onSetFilterOption,
    });
    return (expected: unknown) =>
      expect(onSetFilterOption).toHaveBeenLastCalledWith(name, expected);
  };

  it("sets a number by name", () => {
    const expectSet = renderOption("amount", {
      type: "RANGE",
      range: [0, 10],
      step: 0.5,
      default: 4,
    });
    slide("Amount", "ArrowRight");
    expectSet(4.5);
  });

  it("sets a switch by name", () => {
    const expectSet = renderOption("enabled", { type: "BOOL", default: true });
    toggle("Enabled");
    expectSet(false);
  });

  it("sets a choice by name", async () => {
    const expectSet = renderOption("mode", {
      type: "ENUM",
      default: "A",
      options: [
        { label: "Modes", options: [{ name: "Alpha", value: "A" }] },
        { name: "Beta", value: "B" },
      ],
    });
    await choose("Mode", "Beta");
    expectSet("B");
  });

  it("sets short and long text by name", () => {
    const expectTitle = renderOption("title", { type: "STRING", default: "" });
    type(labelled<HTMLInputElement>("Title"), "new title");
    expectTitle("new title");
    const expectNotes = renderOption("notes", { type: "TEXT", default: "" });
    type(labelled<HTMLTextAreaElement>("Notes"), "new notes");
    expectNotes("new notes");
  });

  it("sets a color by name", () => {
    const expectSet = renderOption("tint", { type: "COLOR", default: [1, 2, 3] });
    act(() => labelled("Tint, #010203").click());
    type(labelled<HTMLInputElement>("Tint hex"), "#102030");
    expectSet([16, 32, 48]);
  });

  it("sets a curve by name", () => {
    const expectSet = renderOption(
      "curve",
      { type: "CURVE", default: "[[0,0],[255,255]]" },
      "[[0,10],[255,240]]",
    );
    act(() => button("Invert").click());
    expectSet("[[0,245],[255,15]]");
  });

  it("sets a palette by name", async () => {
    const expectSet = renderOption("palette", { type: "PALETTE", default: nearest });
    await choose("Palette", "User/Adaptive");
    expectSet(expect.objectContaining({ name: "User/Adaptive" }));
  });

  it("describes a control with its option's description", () => {
    render(
      { amount: { type: "RANGE", range: [0, 10], default: 4, desc: "How much." } },
      { amount: 4 },
    );
    const description = control("slider", "Amount").getAttribute("aria-describedby")!;
    expect(document.getElementById(description)?.textContent).toBe("How much.");
  });

  it("shows the chosen threshold map's pattern in its dropdown", () => {
    const { thresholdMap, thresholdPolarity, thresholdPreview } = orderedOptionTypes;
    render(
      { thresholdMap, thresholdPolarity, thresholdPreview },
      { thresholdMap: thresholdMap.default, thresholdPolarity: thresholdPolarity.default },
    );
    expect(control("combobox", "Threshold map").querySelector("canvas")).not.toBeNull();
    expect(control("combobox", "Threshold polarity").querySelector("canvas")).toBeNull();
  });

  it("edits the selected filter unless given options of its own", () => {
    const setFilterOption = vi.fn();
    const optionTypes = { enabled: { type: "BOOL", default: true } };
    context.current = {
      state: { selected: { filter: { optionTypes, options: { enabled: false } } } },
      actions: { setFilterOption },
    };
    act(() => root.render(<FilterControls />));
    toggle("Enabled");
    expect(setFilterOption).toHaveBeenCalledExactlyOnceWith("enabled", true);

    context.current = { state: { selected: null }, actions: {} };
    act(() => root.render(<FilterControls key="none" />));
    expect(container.textContent).toBe("");
  });

  it("renders options whose stored values are missing or of the wrong type", () => {
    render(
      {
        amount: { type: "RANGE", range: [-1, 1], default: null },
        tint: { type: "COLOR", default: null },
        title: { type: "STRING", default: null },
        notes: { type: "TEXT", default: null },
        curve: { type: "CURVE", default: null },
        enabled: { type: "BOOL", default: null },
        mode: { type: "ENUM", default: null, options: [{ name: "Empty", value: "" }] },
        mystery: { type: "NOT_REAL", default: 1 },
      },
      { amount: "0.25", tint: { invalid: true }, title: 42, curve: 123, enabled: 0 },
    );
    expect(control("slider", "Amount").getAttribute("aria-valuenow")).toBe("0.25");
    expect(labelled<HTMLInputElement>("Title").value).toBe("42");
    expect(labelled<HTMLTextAreaElement>("Notes").value).toBe("");
    expect(labelled<HTMLInputElement>("Curve points").value).toBe("[[0,0],[255,255]]");
    expect(control("switch", "Enabled").getAttribute("aria-checked")).toBe("false");
    expect(control("combobox", "Mode").textContent).toBe("Empty");
    expect(container.textContent).toContain("Unknown setting type");
  });

  describe("number entry", () => {
    const optionTypes = { amount: { type: "RANGE", range: [0, 10], step: 0.5, default: 4 } };

    const enter = (value: string, key: string) => {
      const onSetFilterOption = vi.fn();
      render(optionTypes, { amount: 4 }, { onSetFilterOption });
      const input = labelled<HTMLInputElement>("Amount value");
      act(() => input.focus());
      type(input, value);
      expect(onSetFilterOption).not.toHaveBeenCalled();
      press(input, key);
      return { input, onSetFilterOption };
    };

    it("commits on Enter, clamped to the range", () => {
      const { input, onSetFilterOption } = enter("99", "Enter");
      expect(onSetFilterOption).toHaveBeenCalledExactlyOnceWith("amount", 10);
      expect(input.value).toBe("10");
    });

    it.each([
      ["7", "Escape"],
      ["", "Enter"],
    ])("reverts %j on %s", (value, key) => {
      const { input, onSetFilterOption } = enter(value, key);
      expect(onSetFilterOption).not.toHaveBeenCalled();
      expect(input.value).toBe("4");
    });
  });

  it("follows visibleWhen", () => {
    const optionTypes = {
      mode: { type: "STRING", default: "" },
      rowOrder: {
        type: "STRING",
        default: "",
        visibleWhen: (options: { mode: string }) => options.mode === "rows",
      },
    };
    render(optionTypes, { mode: "other" });
    expect(labelled("Row order")).toBeNull();
    render(optionTypes, { mode: "rows" });
    expect(labelled("Row order")).not.toBeNull();
  });

  it("offers a reset only while a value differs from its default", () => {
    const optionTypes = { tint: { type: "COLOR", default: [1, 2, 3] } };
    const onSetFilterOption = vi.fn();
    render(optionTypes, { tint: [1, 2, 3] }, { onSetFilterOption });
    const reset = () => document.querySelector<HTMLButtonElement>('[data-tip^="Reset "]');
    expect(reset()).toBeNull();
    render(optionTypes, { tint: [9, 9, 9] }, { onSetFilterOption });
    act(() => reset()!.click());
    expect(onSetFilterOption).toHaveBeenCalledExactlyOnceWith("tint", [1, 2, 3]);
  });

  it("runs an action with the canvas and current options", () => {
    const action = vi.fn();
    const inputCanvas = document.createElement("canvas");
    const options = { speed: 3 };
    render({ run: { type: "ACTION", label: "Go", action } }, options, { inputCanvas });
    act(() => button("Go").click());
    expect(action).toHaveBeenCalledWith({}, inputCanvas, undefined, options);
  });

  describe("palette colors", () => {
    const user = paletteList.find((entry) => "colors" in (entry.palette.options ?? {}))!.palette;
    const colors = [
      [1, 2, 3, 255],
      [4, 5, 6, 255],
    ];
    const renderPalette = (props: FilterControlsProps = {}) => {
      const onSetFilterOption = vi.fn();
      const onSetPaletteOption = vi.fn();
      render(
        { palette: { type: "PALETTE", default: user } },
        { palette: { ...user, options: { ...user.options, colors } } },
        { onSetFilterOption, onSetPaletteOption, ...props },
      );
      return { onSetFilterOption, onSetPaletteOption };
    };

    it("removes the chosen color through the palette setter", () => {
      const { onSetFilterOption, onSetPaletteOption } = renderPalette();
      act(() => labelled("Color 1, 1 2 3 255").click());
      act(() => button("Remove").click());
      expect(onSetPaletteOption).toHaveBeenCalledExactlyOnceWith("colors", [colors[1]]);
      expect(onSetFilterOption).not.toHaveBeenCalled();
    });

    it("removes the focused color with the Delete key", () => {
      const { onSetPaletteOption } = renderPalette();
      press(labelled("Color 2, 4 5 6 255"), "Delete");
      expect(onSetPaletteOption).toHaveBeenCalledExactlyOnceWith("colors", [colors[0]]);
    });

    const selectColors = (...clicks: [number, MouseEventInit][]) => {
      for (const [index, keys] of clicks)
        act(() => {
          document
            .querySelectorAll('[aria-label="Palette colors"] [aria-pressed]')
            [index].dispatchEvent(new MouseEvent("click", { bubbles: true, ...keys }));
        });
    };

    it("removes a color clicked with Ctrl", () => {
      const { onSetPaletteOption } = renderPalette();
      selectColors([1, { ctrlKey: true }]);
      expect(onSetPaletteOption).toHaveBeenCalledExactlyOnceWith("colors", [colors[0]]);
    });

    it("removes a range picked with Shift, but never the last color", () => {
      const { onSetPaletteOption } = renderPalette();
      selectColors([1, {}], [0, { shiftKey: true }]);
      press(labelled("Color 1, 1 2 3 255"), "Delete");
      expect(onSetPaletteOption).toHaveBeenCalledExactlyOnceWith("colors", [colors[0]]);
    });

    it("edits a color from a plain click", () => {
      const { onSetPaletteOption } = renderPalette();
      selectColors([1, {}]);
      type(document.querySelector<HTMLInputElement>('input[aria-label="Red"]')!, "40");
      expect(onSetPaletteOption).toHaveBeenLastCalledWith("colors", [colors[0], [40, 5, 6, 255]]);
    });

    it("adds a color typed by channel", () => {
      const onAddPaletteColor = vi.fn();
      renderPalette({ onAddPaletteColor });
      // The picker's own sliders share these names.
      const channel = (name: string) =>
        document.querySelector<HTMLInputElement>(`input[aria-label="${name}"]`)!;
      act(() => labelled("Add color").click());
      type(channel("Red"), "10");
      type(channel("Green"), "20");
      type(channel("Blue"), "999");
      type(channel("Alpha"), "0.5");
      act(() => button("Add to palette").click());
      expect(onAddPaletteColor).toHaveBeenCalledExactlyOnceWith([10, 20, 255, 128]);
    });

    it("extracts colors from the image by either method", async () => {
      const inputCanvas = document.createElement("canvas");
      const red = [255, 0, 0, 255],
        blue = [0, 0, 255, 255];
      const data = new Uint8ClampedArray([red, red, blue, [0, 0, 0, 0]].flat());
      inputCanvas.getContext = vi.fn(() => ({
        getImageData: () => ({ data }),
      })) as unknown as typeof inputCanvas.getContext;
      const { onSetPaletteOption } = renderPalette({ inputCanvas });
      const extract = (count: string) => {
        type(labelled<HTMLInputElement>("Number of colors"), count);
        act(() => button("Extract from image").click());
      };
      act(() => button("Extract").click());
      extract("0");
      expect(onSetPaletteOption).not.toHaveBeenCalled();
      extract("5");
      expect(onSetPaletteOption).toHaveBeenLastCalledWith(
        "colors",
        expect.arrayContaining([red, blue]),
      );
      act(() => button("Extract").click());
      await choose("Method", "Top N by frequency");
      extract("1");
      expect(onSetPaletteOption).toHaveBeenLastCalledWith("colors", [red]);
    });

    it("exports the colors as JSON", async () => {
      const createObjectURL = vi.fn((_: Blob) => "blob:palette");
      const revokeObjectURL = vi.fn();
      vi.stubGlobal("URL", Object.assign(URL, { createObjectURL, revokeObjectURL }));
      const download = vi.spyOn(HTMLAnchorElement.prototype, "click").mockReturnValue();
      try {
        renderPalette();
        openMenu("Palette actions");
        act(() => menuItem("Export").click());
        expect(download).toHaveBeenCalledOnce();
        const reader = new FileReader();
        const loaded = new Promise((resolve) => (reader.onload = resolve));
        reader.readAsText(createObjectURL.mock.calls[0][0]);
        await loaded;
        expect(JSON.parse(reader.result as string)).toEqual(colors);
        expect(revokeObjectURL).toHaveBeenCalledWith("blob:palette");
      } finally {
        download.mockRestore();
        vi.unstubAllGlobals();
      }
    });

    it("favorites a theme, and deletes only saved ones", () => {
      const onDeleteColorPalette = vi.fn();
      const saved = "🎨 mine";
      const withColors = (next: number[][]) =>
        render(
          { palette: { type: "PALETTE", default: user } },
          { palette: { ...user, options: { ...user.options, colors: next } } },
          { onDeleteColorPalette },
        );
      THEMES[saved] = colors;
      try {
        withColors(THEMES.C64);
        openMenu("Palette actions");
        expect(menuItem("Delete")).toBeUndefined();
        act(() => menuItem("Favorite").click());
        expect(JSON.parse(localStorage.getItem("ditherer-palette-favorites")!)).toEqual(["C64"]);
        openMenu("Palette actions");
        act(() => menuItem("Unfavorite").click());
        expect(JSON.parse(localStorage.getItem("ditherer-palette-favorites")!)).toEqual([]);

        withColors(colors);
        openMenu("Palette actions");
        act(() => menuItem("Delete").click());
        expect(onDeleteColorPalette).toHaveBeenCalledExactlyOnceWith(saved);
      } finally {
        delete THEMES[saved];
      }
    });

    it("applies a searched theme and remembers it", () => {
      const { onSetPaletteOption } = renderPalette();
      act(() => labelled("Palette theme, Custom").click());
      type(
        document.querySelector<HTMLInputElement>('[placeholder="Search palettes"]')!,
        "teletext_bbc",
      );
      const results = [...document.querySelectorAll<HTMLElement>("[cmdk-item]")];
      act(() =>
        results.find((item) => item.textContent!.startsWith("BBC Micro Teletext"))!.click(),
      );
      expect(onSetPaletteOption).toHaveBeenCalledWith("colors", THEMES.TELETEXT_BBC_MICRO);
      expect(localStorage.getItem("ditherer-palette-recents")).toContain("TELETEXT_BBC_MICRO");
    });

    it("narrows the themes to one group and stars a favorite", () => {
      renderPalette();
      act(() => labelled("Palette theme, Custom").click());
      const pill = (name: string) =>
        [...document.querySelectorAll<HTMLButtonElement>("[data-part=chip]")].find(
          (chip) => chip.textContent === name,
        )!;
      const names = () =>
        [...document.querySelectorAll<HTMLElement>("[cmdk-item]")].map((item) => item.textContent!);
      expect(names()).toContain("Apple II");
      act(() => pill("Decades").click());
      expect(pill("Decades").getAttribute("aria-pressed")).toBe("true");
      expect(names()).not.toContain("Apple II");
      expect(names()).toContain("Eighties");
      const row = [...document.querySelectorAll<HTMLElement>("[cmdk-item]")].find(
        (item) => item.textContent === "Eighties",
      )!;
      act(() => row.querySelector<HTMLElement>("[data-part=favorite]")!.click());
      expect(localStorage.getItem("ditherer-palette-favorites")).toContain("EIGHTIES");
      expect(document.querySelector("[cmdk-item]")).not.toBeNull();
      act(() => pill("All").click());
      expect(names()).toContain("Apple II");
    });

    it("keeps the import dialog open until the JSON is a palette", () => {
      const { onSetPaletteOption } = renderPalette();
      act(() => button("Import").click());
      const importIt = () =>
        act(() =>
          [...document.querySelectorAll<HTMLButtonElement>("[role=dialog] button")]
            .find((element) => element.textContent === "Import")!
            .click(),
        );
      type(labelled<HTMLTextAreaElement>("Palette JSON"), '{"not":"a palette"}');
      importIt();
      expect(onSetPaletteOption).not.toHaveBeenCalled();
      expect(document.querySelector("[role=alert]")!.textContent).not.toBe("");

      type(labelled<HTMLTextAreaElement>("Palette JSON"), "[[7,8,9]]");
      importIt();
      expect(onSetPaletteOption).toHaveBeenCalledExactlyOnceWith("colors", [[7, 8, 9, 255]]);
      expect(document.querySelector("[role=dialog]")).toBeNull();
    });

    it("saves under a new name and rejects a taken one", () => {
      const onSaveColorPalette = vi.fn();
      const taken = "🎨 taken";
      THEMES[taken] = [[0, 0, 0, 255]];
      try {
        renderPalette({ onSaveColorPalette });
        openMenu("Palette actions");
        act(() => menuItem("Save").click());
        const name = labelled<HTMLInputElement>("Palette name");
        type(name, "taken");
        press(name, "Enter");
        expect(onSaveColorPalette).not.toHaveBeenCalled();
        type(name, "mine");
        press(name, "Enter");
        expect(onSaveColorPalette).toHaveBeenCalledExactlyOnceWith("🎨 mine", colors);
      } finally {
        delete THEMES[taken];
      }
    });
  });
});

it.each(["Program", "Custom shader"] as const)(
  "can reset a %s draft without approving or applying it",
  async (kind) => {
    const { CodeEditor } = await import("@src/ui/controls/CodeEditor");
    const { customShader, program, codeAllowed } = await import("@gyng/ditherer-filters");
    const initial = String(
      kind === "Program" ? program.defaults?.program : customShader.defaults.shader,
    );
    const apply = vi.fn();
    act(() =>
      root.render(<CodeEditor code={{ kind, text: initial }} origin="editor" apply={apply} />),
    );
    const label = kind + " code";
    const field = labelled<HTMLTextAreaElement>(label);
    const text = initial + "\n// unchecked draft";
    type(field, text);
    expect(button(kind === "Program" ? "Allow and run" : "Run code")).toBeTruthy();
    act(() => button(label).click());
    act(() => labelled("Reset " + label).click());
    expect(field.value).toBe(initial);
    expect(apply).not.toHaveBeenCalled();
    expect(codeAllowed({ kind, text })).toBe(kind === "Custom shader");
  },
);
