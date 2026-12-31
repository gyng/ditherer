// Lists the text of the app in src/i18n/messages.json, and that of filters, looks and palettes in
// src/i18n/catalog.json. Translations are made from them and checked against them.
// Run it with --check to only compare.
import fs from "node:fs";
import path from "node:path";
import { parseAst } from "vite";
import { catalogTexts, listedTexts } from "./i18nTexts";

const files = (dir) =>
  fs
    .readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((file) => file.isFile() && /\.tsx?$/.test(file.name) && !file.name.endsWith(".d.ts"))
    .map((file) => path.join(file.parentPath, file.name))
    .sort();

const plain = new Set();
/** The text for one, by the text for many. */
const plurals = new Map();
const add = (text) => {
  if (/[A-Za-z]{2}/.test(text)) plain.add(text);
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

const visit = (node, file, inFunction, parent) => {
  if (!node || typeof node.type !== "string") return;
  if (/^(TS(?!As|NonNull|Satisfies)|Import)/.test(node.type)) return;
  const inside = inFunction || /Function|MethodDefinition|PropertyDefinition/.test(node.type);
  if (node.type === "CallExpression") {
    const name = node.callee.name;
    if (name === "plural") {
      plurals.set(textOf(node.arguments[2]), textOf(node.arguments[1]));
    } else if (name === "t") {
      const text = textOf(node.arguments[0]);
      if (text !== null)
        return (
          add(text), node.arguments.slice(1).forEach((item) => visit(item, file, inside, node))
        );
    }
    if (/^console\./.test(`${node.callee.object?.name}.`)) return;
  }
  // Such as the longer help texts.
  if (!inside && node.type === "VariableDeclarator" && node.init) {
    const long = textOf(node.init);
    if (long && sentence(long)) return add(long);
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
    if (shown) add(pattern(node));
    if (text !== null || shown) return;
  }
  for (const key of Object.keys(node)) {
    const child = node[key];
    if (Array.isArray(child)) child.forEach((item) => visit(item, file, inside, node));
    else if (child && typeof child === "object") visit(child, file, inside, node);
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
for (const key of plurals.keys()) plain.delete(key);
for (const text of listedTexts()) plain.add(text);
const sort = (texts) => [...texts].sort();
const written = {
  "src/i18n/messages.json": {
    text: sort(plain),
    plural: Object.fromEntries([...plurals].sort(([a], [b]) => (a < b ? -1 : 1))),
  },
  "src/i18n/catalog.json": { text: sort(catalogTexts()).filter((text) => !plain.has(text)) },
};
for (const [file, content] of Object.entries(written)) {
  const text = `${JSON.stringify(content, null, 2)}\n`;
  if (!process.argv.includes("--check")) fs.writeFileSync(file, text);
  else if (fs.readFileSync(file, "utf8") !== text) {
    console.error(`${file} is out of date. Run npm run i18n and translate what is new.`);
    process.exitCode = 1;
  }
  console.log(`${file}: ${content.text.length} texts`);
}
