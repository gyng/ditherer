import { afterEach, describe, expect, it, vi } from "vitest";
import {
  comboOf,
  findShortcut,
  isChanged,
  keysOf,
  refusalOf,
  resetShortcut,
  resetShortcuts,
  setShortcut,
  SHORTCUT_GROUPS,
} from "utils/shortcuts";

const press = (key: string, held: Partial<KeyboardEvent> = {}, code = "") =>
  comboOf({ key, code, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...held });

describe("shortcuts", () => {
  afterEach(resetShortcuts);

  it("reads the keys that are pressed", () => {
    expect(press("s", { ctrlKey: true })).toBe("Mod+S");
    expect(press("s", { metaKey: true })).toBe("Mod+S");
    expect(press("Z", { metaKey: true, shiftKey: true })).toBe("Mod+Shift+Z");
    // The sign tells of Shift already, and a Mac gives another letter with Alt.
    expect(press("?", { shiftKey: true })).toBe("?");
    expect(press("ß", { altKey: true }, "KeyS")).toBe("Alt+S");
    expect(press("Shift", { shiftKey: true })).toBeNull();
  });

  it("has no combination twice, and none that cannot be used", () => {
    const all = SHORTCUT_GROUPS.flatMap(({ shortcuts }) => shortcuts);
    const keys = all.flatMap((one) => one.keys);
    expect(new Set(keys).size).toBe(keys.length);
    for (const { id, keys: own } of all)
      expect(own.filter((key) => refusalOf(key, id))).toEqual([]);
    expect(refusalOf("Delete", "tool-brush")).toBeTruthy();
  });

  it("takes a combination from the command that had it, and gives all back on reset", () => {
    expect(setShortcut("tool-brush", "E").map(({ id }) => id)).toEqual(["tool-eraser"]);
    expect(findShortcut("E")?.id).toBe("tool-brush");
    expect(keysOf("tool-eraser")).toEqual([]);
    expect(findShortcut("B")).toBeUndefined();
    expect(localStorage.getItem("ditherer-shortcuts")).toContain("tool-brush");
    resetShortcuts();
    expect(findShortcut("E")?.id).toBe("tool-eraser");
    expect(localStorage.getItem("ditherer-shortcuts")).toBeNull();
  });

  it("refuses what the browser or the page needs", () => {
    for (const combo of ["Mod+W", "Tab", "Shift+Tab", "Space", "Mod+V"])
      expect(refusalOf(combo)).toBeTruthy();
    expect(refusalOf("Mod+S")).toBeNull();
  });

  it("gives one its own keys back, and forgets a change that changes nothing", () => {
    setShortcut("tool-brush", "E");
    expect(resetShortcut("tool-brush")).toEqual([]);
    expect(keysOf("tool-brush")).toEqual(["B"]);
    // Its key is free again, and comes back with its own reset.
    expect(isChanged("tool-eraser")).toBe(true);
    resetShortcut("tool-eraser");
    expect(keysOf("tool-eraser")).toEqual(["E"]);
    expect(localStorage.getItem("ditherer-shortcuts")).toBeNull();
    // Another has the key by now, and loses it.
    setShortcut("tool-brush", null);
    setShortcut("tool-fill", "B");
    expect(resetShortcut("tool-brush")).toMatchObject([{ id: "tool-fill", keys: ["B"] }]);
    expect(findShortcut("B")?.id).toBe("tool-brush");
  });

  it("leaves a key to the command it was given to when a later default wants it", async () => {
    localStorage.setItem(
      "ditherer-shortcuts",
      JSON.stringify({ "tool-brush": ["K"], "frame-play": ["Q"], "zoom-out": ["1"] }),
    );
    vi.resetModules();
    const fresh = await import("utils/shortcuts");
    expect(fresh.findShortcut("K")?.id).toBe("tool-brush");
    expect(fresh.findShortcut("Q")?.id).toBe("play");
    expect(fresh.findShortcut("1")?.id).toBe("zoom-out");
    const all = fresh.SHORTCUT_GROUPS.flatMap(({ shortcuts }) => shortcuts);
    const keys = all.flatMap(({ id }) => fresh.keysOf(id));
    expect(new Set(keys).size).toBe(keys.length);
    fresh.resetShortcuts();
  });
});
