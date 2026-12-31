# 180: Languages

The app starts in English, as the translations are by AI, and can be switched beside Menu. To a new visitor whose
browser prefers another language, `LanguageMenu` offers that one once, in its own words (`offer` in `LANGUAGES`).
There are Simplified Chinese,
Japanese, Korean, Spanish, French, German, Brazilian Portuguese and Russian, followed by Traditional Chinese (Taiwan), Italian, Hindi, Indonesian, Vietnamese and Turkish. Right-to-left languages need a mirrored
layout first.

## How

- The English text is the key: `t("Open output")`. Text without a translation shows in English.
- `t` takes values for `{name}` in the text, and `plural` picks the form for a number with `Intl.PluralRules`.
- `t` reads the current language when it is called. `App` calls `useLanguage()`, which draws everything again
  after a switch. So must each `memo` component, and each `useMemo` that holds text needs the language as a dependency.
  Nothing is mounted anew, so an open video, drawing or show is kept.
- Lists outside of functions keep English text, and what shows them calls `t(item.label)`.
- Errors and the Live session make English sentences. `tMessage` finds the text such a sentence was made from.
- Never translate a value that code compares, only what is drawn.
- `npm run i18n` lists the text of the app in `src/i18n/messages.json`, and that of filters, looks and palettes in
  `src/i18n/catalog.json`, each with up to four places that show it. A test checks that each language has it all and
  keeps the placeholders.
- Translate from the places, not from the words alone: "Chips" sits on a circuit board. When the places do not make a
  meaning clear, add it to `src/i18n/notes.json`, which goes into the lists as a note.
- A text has one translation. When two of its places need different words, change the English of one. Where the English
  should stay the same, add a hint after `##`, as in `t("Play##tab for performing")`. English shows only what is before
  it, and each hint gets a translation of its own.
- Join lists with `list()`, which knows how each language says "and" and "or".

## What stays English

Names of filters, looks and palettes, so that guides, links and searches match. The tools of browser agents. What a
person typed. Messages for the console.

## Files

Each language has `locales/<code>.json` and `locales/<code>.catalog.json`. They load before the first paint, and
the service worker keeps only the language in use.

## Steps

1. Menus, buttons and messages.
2. Settings of filters and their explanations, and what looks and palettes say about themselves.

The translations are not checked by native speakers.
