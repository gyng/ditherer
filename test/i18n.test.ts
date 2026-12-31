// @vitest-environment node
import fs from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import catalog from "@src/i18n/catalog.json";
import messages from "@src/i18n/messages.json";
import { LANGUAGES, matchLanguage } from "@src/i18n";

const read = (name: string) =>
  JSON.parse(fs.readFileSync(`src/i18n/locales/${name}.json`, "utf8")) as Record<
    string,
    string | Record<string, string>
  >;
const placesIn = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();

describe.each(LANGUAGES.filter(({ code }) => code !== "en"))("$name", ({ code }) => {
  const ui = read(code);
  const about = read(`${code}.catalog`);

  it("has every text and no other", () => {
    const wanted = [...Object.keys(messages.text), ...Object.keys(messages.plural)].sort();
    expect(Object.keys(ui).sort()).toEqual(wanted);
    expect(Object.keys(about).sort()).toEqual(Object.keys(catalog.text).sort());
  });

  it("keeps the places for values", () => {
    const wrong = [...Object.entries(ui), ...Object.entries(about)].filter(([key, made]) =>
      (typeof made === "string"
        ? [made]
        : // One may do without its number, as in "the filter".
          Object.entries(made).flatMap(([form, text]) =>
            form === "one" && text && !placesIn(text).length ? [] : [text],
          )
      ).some((text) => !text.trim() || placesIn(text).join() !== placesIn(key).join()),
    );
    expect(wrong).toEqual([]);
  });

  it("has a form for every count", () => {
    const { pluralCategories } = new Intl.PluralRules(code).resolvedOptions();
    for (const key of Object.keys(messages.plural))
      expect(Object.keys(ui[key]).sort(), key).toEqual([...pluralCategories].sort());
  });
});

describe("choosing a language", () => {
  it("takes the first preferred one that there is", () => {
    expect(matchLanguage(["nl-NL", "fr-CA", "de"])).toBe("fr");
    expect(matchLanguage(["pt-PT"])).toBe("pt-BR");
    expect(matchLanguage(["zh-Hans-SG"])).toBe("zh-CN");
    expect(matchLanguage(["nl"])).toBe("en");
  });

  it("tells the two ways of writing Chinese apart", () => {
    for (const tag of ["zh-TW", "zh-HK", "zh-Hant", "zh-Hant-HK"])
      expect(matchLanguage([tag, "en-US"])).toBe("zh-TW");
    for (const tag of ["zh", "zh-CN", "zh-SG", "zh-Hans-HK"])
      expect(matchLanguage([tag, "en-US"])).toBe("zh-CN");
  });
});

describe("the language offered to a new visitor", () => {
  const offerTo = async (languages: string[], kept: Record<string, string> = {}) => {
    vi.stubGlobal("navigator", { languages });
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => kept[key] ?? null,
      setItem: (key: string, value: string) => (kept[key] = value),
    });
    const { languageToOffer, languageWasOffered } = await import("@src/i18n");
    const offered = languageToOffer()?.code;
    languageWasOffered();
    return [offered, languageToOffer()?.code];
  };
  afterEach(() => vi.unstubAllGlobals());

  it("is that of the browser, once, unless it is English or one was chosen", async () => {
    expect(await offerTo(["ja-JP", "en"])).toEqual(["ja", undefined]);
    expect(await offerTo(["en-GB", "ja"])).toEqual([undefined, undefined]);
    expect(await offerTo(["nl"])).toEqual([undefined, undefined]);
    expect(await offerTo(["ja"], { "ditherer-language": "en" })).toEqual([undefined, undefined]);
  });

  it("is asked for in every language but English", () => {
    const asking = LANGUAGES.filter((language) => "offer" in language).map(({ code }) => code);
    expect(asking).toEqual(LANGUAGES.map(({ code }) => code).filter((code) => code !== "en"));
  });
});

describe("a chosen language", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("fills in values, counts and finished messages, and leaves the rest in English", async () => {
    vi.stubGlobal("document", { documentElement: { lang: "en" } });
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
    vi.resetModules();
    const { plural, setLanguage, t, tMessage } = await import("@src/i18n");
    await setLanguage("ru");
    expect(document.documentElement.lang).toBe("ru");
    expect(t("Turn on {name}", { name: "Bloom" })).toContain("Bloom");
    expect(t("Turn on {name}", { name: "Bloom" })).not.toContain("Turn on");
    expect(t("My own look")).toBe("My own look");
    expect(new Set([1, 2, 5].map((n) => plural(n, "{count} frame", "{count} frames"))).size).toBe(
      3,
    );
    // As an error or the Live session made it.
    expect(tMessage("Turn on Bloom")).toBe(t("Turn on {name}", { name: "Bloom" }));
    expect(tMessage("Nobody wrote this sentence")).toBe("Nobody wrote this sentence");
  });

  it("finds filters by translated words, and gives back entries with their English keys", async () => {
    vi.stubGlobal("document", { documentElement: { lang: "en" } });
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
    vi.resetModules();
    const { setLanguage, t } = await import("@src/i18n");
    const { allFilters, catalogFor } = await import("components/filterCatalog");
    const { searchFilterIndex } = await import("components/filterSearch");
    await setLanguage("de");
    const { searchIndex, filterByName } = catalogFor(allFilters);
    const { items } = searchFilterIndex(searchIndex, t("Blur & Edges"));
    expect(items).toContain(filterByName.get("Bloom"));
  });

  it("keeps the language chosen last, though the one before it loads later", async () => {
    const saved: string[] = [];
    vi.stubGlobal("document", { documentElement: { lang: "en" } });
    vi.stubGlobal("localStorage", {
      getItem: () => null,
      setItem: (_: string, code: string) => saved.push(code),
    });
    vi.resetModules();
    const { getLanguage, setLanguage } = await import("@src/i18n");
    await Promise.all([setLanguage("de"), setLanguage("fr")]);
    expect(getLanguage()).toBe("fr");
    expect(saved).toEqual(["fr"]);
  });
});
