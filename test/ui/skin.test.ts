import { afterEach, describe, expect, it } from "vitest";
import {
  applyTheme,
  DEFAULT_THEME,
  readStoredTheme,
  THEMES,
  THEME_STORAGE_KEY,
} from "@src/ui/skin";
import indexHtml from "../../index.html?raw";

const inlineScript = new DOMParser()
  .parseFromString(indexHtml, "text/html")
  .querySelector("script:not([src], [type])")!.textContent!;

const attributesFrom = (apply: () => void) => {
  const root = document.documentElement;
  delete root.dataset.skin;
  delete root.dataset.theme;
  apply();
  return { skin: root.dataset.skin, theme: root.dataset.theme };
};

afterEach(() => localStorage.clear());

describe("index.html's first paint matches applyTheme", () => {
  it.each(THEMES)("for $value", ({ value, skin }) => {
    localStorage.setItem(THEME_STORAGE_KEY, value);
    const firstPaint = attributesFrom(() => new Function(inlineScript)());
    expect(firstPaint).toEqual({ skin, theme: value });
    expect(attributesFrom(() => applyTheme(readStoredTheme()))).toEqual(firstPaint);
  });

  it("when nothing is stored", () => {
    const firstPaint = attributesFrom(() => new Function(inlineScript)());
    expect(firstPaint).toEqual({ skin: "modern", theme: DEFAULT_THEME });
    expect(attributesFrom(() => applyTheme(readStoredTheme()))).toEqual(firstPaint);
  });
});
