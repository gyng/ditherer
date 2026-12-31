// Lists the text of the app in src/i18n/messages.json, and that of filters, looks and palettes in
// src/i18n/catalog.json, each with the places that show it. Translations are made from them and checked
// against them. What the places do not tell is in src/i18n/notes.json, written by hand.
// Run it with --check to only compare.
import fs from "node:fs";
import path from "node:path";
import { parseAst } from "vite";
import notes from "../src/i18n/notes.json";
import { catalogTexts, listedTexts } from "./i18nTexts";

const files = (dir) =>
  fs
    .readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((file) => file.isFile() && /\.tsx?$/.test(file.name) && !file.name.endsWith(".d.ts"))
    .map((file) => path.join(file.parentPath, file.name))
    .sort();

/** The places of each text. */
const plain = new Map();
/** The text for one, by the text for many. */
const plurals = new Map();
const add = (text, place) => {
  const places = plain.get(text) ?? plain.set(text, []).get(text);
  if (place && !places.includes(place)) places.push(place);
};
/** What the code shows, unless it is only a sign or a unit. */
const found = (text, place) => {
  if (/[A-Za-z]{2}/.test(text)) add(text, place);
};
/** Such as "Shell/ExportDialog, Button label". */
const placeOf = (file, spot) =>
  [file.replace(/^src\/(components\/)?|(\/index)?\.tsx?$/g, ""), spot].filter(Boolean).join(", ");
const spotOf = (node, spot) => {
  if (node.type === "JSXElement") return node.openingElement.name.name ?? spot;
  if (node.type === "JSXAttribute") return `${spot} ${node.name.name}`;
  if (node.type === "Property") return node.key.name ?? spot;
  return spot;
};
// Constants are shown by a component that translates them.
const SHOWN =
  /^(label|hint|desc|description|title|text|note|tip|reason|heading|summary|group|message|status)$/;
const NOT_TEXT =
  /presets\.ts$|paletteHelpers|filterCatalog|webmcp|gl-smoke|shaderDraft|showcase|skin\.ts$/;
const sentence = (text) =>
  /^[A-Z][^{};]*[a-z ]{4}/.test(text) &&
  / /.test(text) &&
  !/[;{}=]|uniform|vec\d|^[A-Z_]+$/.test(text.replace(/\{\w+\}/g, ""));

const textOf = (node) =>
  node?.type === "Literal" && typeof node.value === "string"
    ? node.value
    : node?.type === "TemplateLiteral" && node.expressions.length === 0
      ? node.quasis[0].value.cooked
      : null;

/** A template or a sum as a text with places, for messages that are made where `t` is not used. */
const pattern = (node) => {
  let places = 0;
  const parts = (part) => {
    const text = textOf(part);
    if (text !== null) return text;
    if (part.type === "TemplateLiteral")
      return part.quasis
        .map(
          (quasi, index) =>
            quasi.value.cooked +
            (index < part.expressions.length ? parts(part.expressions[index]) : ""),
        )
        .join("");
    if (part.type === "BinaryExpression" && part.operator === "+")
      return parts(part.left) + parts(part.right);
    return `{value${++places > 1 ? places : ""}}`;
  };
  return parts(node);
};

const visit = (node, file, inFunction, parent, around = "") => {
  if (!node || typeof node.type !== "string") return;
  if (/^(TS(?!As|NonNull|Satisfies)|Import)/.test(node.type)) return;
  const spot = spotOf(node, around);
  const inside = inFunction || /Function|MethodDefinition|PropertyDefinition/.test(node.type);
  if (node.type === "CallExpression") {
    const name = node.callee.name;
    if (name === "plural") {
      plurals.set(textOf(node.arguments[2]), textOf(node.arguments[1]));
      add(textOf(node.arguments[2]), placeOf(file, spot));
    } else if (name === "t") {
      const text = textOf(node.arguments[0]);
      if (text !== null)
        return (
          found(text, placeOf(file, spot)),
          node.arguments.slice(1).forEach((item) => visit(item, file, inside, node, spot))
        );
    }
    if (/^console\./.test(`${node.callee.object?.name}.`)) return;
  }
  // Such as the longer help texts.
  if (!inside && node.type === "VariableDeclarator" && node.init) {
    const long = textOf(node.init);
    if (long && sentence(long)) return found(long, placeOf(file, node.id.name));
  }
  const isLive = file.startsWith("src/live/") || /liveVideo|audioSources|projectFile/.test(file);
  const text = textOf(node);
  if (
    text !== null ||
    node.type === "TemplateLiteral" ||
    (node.type === "BinaryExpression" && node.operator === "+")
  ) {
    const isError = parent?.type === "NewExpression" && /Error$/.test(parent.callee.name ?? "");
    const isConstant =
      !inside && parent?.type === "Property" && parent.value === node && text !== null;
    const shown =
      (isConstant &&
        (SHOWN.test(parent.key.name ?? parent.key.value) || /^[A-Z].* [a-z]/.test(text))) ||
      ((isLive || isError) && inside && sentence(pattern(node)));
    if (shown) found(pattern(node), placeOf(file, isError ? "error" : spot));
    if (text !== null || shown) return;
  }
  for (const key of Object.keys(node)) {
    const child = node[key];
    if (Array.isArray(child)) child.forEach((item) => visit(item, file, inside, node, spot));
    else if (child && typeof child === "object") visit(child, file, inside, node, spot);
  }
};

for (const file of files("src")) {
  if (NOT_TEXT.test(file) || file.startsWith("src/i18n/")) continue;
  visit(
    parseAst(fs.readFileSync(file, "utf8"), { lang: file.endsWith("x") ? "tsx" : "ts" }),
    file,
    false,
    null,
  );
}
for (const [place, texts] of listedTexts()) for (const text of texts) add(text, place);
const catalog = catalogTexts();
const PLACES = 4;
/** The texts in order, each with its note and its first places. */
const withPlaces = (texts) =>
  Object.fromEntries(
    [...texts].sort().map((text) => {
      const places = [...(plain.get(text) ?? []), ...(catalog.get(text) ?? [])];
      const more = places.length - PLACES;
      return [
        text,
        [
          ...(notes[text] ? [`Note: ${notes[text]}`] : []),
          ...places.slice(0, PLACES),
          ...(more > 0 ? [`and ${more} more`] : []),
        ],
      ];
    }),
  );
for (const text of Object.keys(notes))
  if (!plain.has(text) && !catalog.has(text)) {
    console.error(`src/i18n/notes.json has a note on a text that is gone: ${text}`);
    process.exitCode = 1;
  }
const written = {
  "src/i18n/messages.json": {
    text: withPlaces([...plain.keys()].filter((text) => !plurals.has(text))),
    plural: Object.fromEntries(
      [...plurals]
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([many, one]) => [many, { one, places: plain.get(many) }]),
    ),
  },
  "src/i18n/catalog.json": {
    text: withPlaces([...catalog.keys()].filter((text) => !plain.has(text))),
  },
};
for (const [file, content] of Object.entries(written)) {
  const text = `${JSON.stringify(content, null, 2)}\n`;
  if (!process.argv.includes("--check")) fs.writeFileSync(file, text);
  else if (fs.readFileSync(file, "utf8") !== text) {
    console.error(`${file} is out of date. Run npm run i18n and translate what is new.`);
    process.exitCode = 1;
  }
  console.log(`${file}: ${Object.keys(content.text).length} texts`);
}
