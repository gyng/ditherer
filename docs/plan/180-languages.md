# 180: Languages

The app follows the language of the browser and can be switched beside Menu. It starts with Simplified Chinese,
Japanese, Korean, Spanish, French, German, Brazilian Portuguese and Russian. Right-to-left languages need a mirrored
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
  `src/i18n/catalog.json`. A test checks that each language has it all and
  keeps the placeholders.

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
