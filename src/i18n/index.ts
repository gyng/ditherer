import { useSyncExternalStore } from "react";

/**
 * Each language by its own name, as someone looking for it would know it. `offer` asks a visitor
 * whose browser prefers it, before its file is loaded.
 */
export const LANGUAGES = [
  { code: "en", name: "English" },
  { code: "zh-CN", name: "简体中文", offer: "切换到简体中文？" },
  { code: "zh-TW", name: "繁體中文", offer: "切換到繁體中文？" },
  { code: "ja", name: "日本語", offer: "日本語で表示しますか？" },
  { code: "ko", name: "한국어", offer: "한국어로 표시할까요?" },
  { code: "es", name: "Español", offer: "¿Ver en español?" },
  { code: "fr", name: "Français", offer: "Afficher en français ?" },
  { code: "de", name: "Deutsch", offer: "Auf Deutsch anzeigen?" },
  { code: "pt-BR", name: "Português (Brasil)", offer: "Ver em português?" },
  { code: "ru", name: "Русский", offer: "Показать на русском?" },
  { code: "it", name: "Italiano", offer: "Visualizzare in italiano?" },
  { code: "hi", name: "हिन्दी", offer: "हिन्दी में देखें?" },
  { code: "id", name: "Bahasa Indonesia", offer: "Tampilkan dalam bahasa Indonesia?" },
  { code: "vi", name: "Tiếng Việt", offer: "Hiển thị bằng tiếng Việt?" },
  { code: "tr", name: "Türkçe", offer: "Türkçe gösterilsin mi?" },
] as const;
export type Language = (typeof LANGUAGES)[number]["code"];

type Forms = Partial<Record<Intl.LDMLPluralRule, string>>;
type Dictionary = Record<string, string | Forms>;
type Values = Record<string, string | number>;

const KEY = "ditherer-language";
const OFFERED = "ditherer-language-offered";
const files = import.meta.glob<Dictionary>("./locales/*.json", { import: "default" });

let current: Language = "en";
let words: Dictionary = {};
let rules = new Intl.PluralRules("en");
let asked = 0;
const listeners = new Set<() => void>();

/** The language to use for a list of preferred ones, such as `navigator.languages`. */
export const matchLanguage = (preferred: readonly string[]): Language => {
  for (const tag of preferred) {
    const [base] = tag.toLowerCase().split("-");
    // By script, or by where the traditional one is written. A stated script wins.
    if (base === "zh") return /hant|^zh-(tw|hk|mo)\b/i.test(tag) ? "zh-TW" : "zh-CN";
    const found = LANGUAGES.find(({ code }) => code.toLowerCase().split("-")[0] === base);
    if (found) return found.code;
  }
  return "en";
};

const stored = (): Language | null => {
  try {
    const code = localStorage.getItem(KEY);
    return LANGUAGES.find((language) => language.code === code)?.code ?? null;
  } catch {
    return null;
  }
};

const show = async (language: Language, patience = 0) => {
  const ask = ++asked;
  // The second has what is said about filters, looks and palettes.
  const parts = [`./locales/${language}.json`, `./locales/${language}.catalog.json`]
    .map((name) => files[name])
    .filter(Boolean);
  // Offline, or after an update took the files away: English is better than no app.
  const loaded = await Promise.race([
    Promise.all(parts.map((load) => load())).catch(() => null),
    ...(patience ? [new Promise<null>((done) => setTimeout(done, patience, null))] : []),
  ]);
  if (ask !== asked) return true;
  if (!loaded) return false;
  const next: Dictionary = Object.assign({}, ...loaded);
  current = language;
  words = next;
  rules = new Intl.PluralRules(language);
  document.documentElement.lang = language;
  listeners.forEach((notify) => notify());
  return true;
};

/**
 * Call once before the first paint. English until another is chosen, as the translations are by AI.
 * A connection this slow must not hold up the app.
 */
export const startLanguage = () => show(stored() ?? "en", 8000);

/** What the browser prefers, to be offered once to someone who has not chosen a language. */
export const languageToOffer = () => {
  try {
    if (stored() || localStorage.getItem(OFFERED)) return null;
  } catch {
    // It would come back on every visit.
    return null;
  }
  const language = matchLanguage(navigator.languages ?? []);
  return LANGUAGES.find((one) => one.code === language && "offer" in one) ?? null;
};

export const languageWasOffered = () => {
  try {
    localStorage.setItem(OFFERED, "1");
  } catch {
    // Then it was not offered either.
  }
};

/** Says whether the language could be loaded. */
export const setLanguage = async (language: Language) => {
  const shown = await show(language);
  if (!shown) return false;
  // Another was chosen while this one loaded.
  if (current !== language) return true;
  try {
    localStorage.setItem(KEY, language);
  } catch {
    // It holds until the page closes.
  }
  return true;
};

export const getLanguage = () => current;

/** Draws the component again when the language changes. Needed wherever `t` runs while drawing. */
/** "A, B and C", or "A, B or C", as the language writes it. */
export const list = (items: string[], type: "conjunction" | "disjunction" = "conjunction") =>
  new Intl.ListFormat(current, { type }).format(items);

export const useLanguage = () =>
  useSyncExternalStore((notify) => {
    listeners.add(notify);
    return () => listeners.delete(notify);
  }, getLanguage);

const fill = (text: string, values?: Values) =>
  values ? text.replace(/\{(\w+)\}/g, (whole, name) => String(values[name] ?? whole)) : text;

const own = (key: string) =>
  Object.prototype.hasOwnProperty.call(words, key) ? words[key] : undefined;

/**
 * The text in the current language. `{name}` in it is replaced by a value. Where one English word
 * needs different translations, say which after two signs, as in "Light##theme". They are not shown.
 */
export const t = (text: string, values?: Values): string => {
  const found = own(text);
  return fill(typeof found === "string" ? found : text.replace(/##.*$/s, ""), values);
};

const templates = new Map<string, { language: Language; list: [RegExp, string][] }>();
/**
 * The same for a finished English sentence, as errors and the Live session give them. Finds the
 * text it was made from, so that `Cue 3 skipped.` is read as `Cue {number} skipped.`
 */
export const tMessage = (message: string): string => {
  if (current === "en" || !message || own(message) !== undefined) return t(message);
  let made = templates.get("all");
  if (made?.language !== current) {
    const list = Object.keys(words)
      .filter((key) => /\{\w+\}/.test(key) && /[a-z]{3}/i.test(key.replace(/\{\w+\}/g, "")))
      // The most said beside the values wins.
      .sort((a, b) => b.replace(/\{\w+\}/g, "").length - a.replace(/\{\w+\}/g, "").length)
      .map((key): [RegExp, string] => [
        new RegExp(
          `^${key
            .split(/\{\w+\}/)
            .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
            .join("(.+?)")}$`,
        ),
        key,
      ]);
    made = { language: current, list };
    templates.set("all", made);
  }
  for (const [pattern, key] of made.list) {
    const found = pattern.exec(message);
    if (!found) continue;
    const names = [...key.matchAll(/\{(\w+)\}/g)].map(([, name]) => name);
    // A sentence in it is ours too. A single name may be that of a filter, which stays English.
    const inner = (text: string) => (/[.!?]$/.test(text) ? t(text) : text);
    return t(key, Object.fromEntries(names.map((name, index) => [name, inner(found[index + 1])])));
  }
  return message;
};

/** `plural(2, "{count} color", "{count} colors")`. The key is the form for many. */
export const plural = (count: number, one: string, many: string, values?: Values): string => {
  const forms = own(many);
  const text =
    typeof forms === "object"
      ? (forms[rules.select(count)] ?? forms.other)
      : typeof forms === "string"
        ? forms
        : undefined;
  return fill(text ?? (count === 1 ? one : many), {
    count: count.toLocaleString(current),
    ...values,
  });
};
