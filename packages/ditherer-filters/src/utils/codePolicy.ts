// Exact text, scoped to this page. No project, option, URL or storage field
// is a grant. Workers receive grants separately from serialized options.
export type CodeKind = "Program" | "Custom shader";
export type SourceCode = { kind: CodeKind; text: string };
const allowed = new Map<CodeKind, Set<string>>();
export function allowCode({ kind, text }: SourceCode) {
  if (typeof text !== "string") throw new Error("Expected source text");
  let entries = allowed.get(kind);
  if (!entries) allowed.set(kind, (entries = new Set()));
  entries.add(text);
}
export const codeAllowed = ({ kind, text }: SourceCode) => allowed.get(kind)?.has(text) === true;
export function filterCode(name: string, options?: Record<string, unknown>): SourceCode | null {
  if (name !== "Program" && name !== "Custom shader") return null;
  const text = options?.[name === "Program" ? "program" : "shader"];
  return typeof text === "string" ? { kind: name, text } : null;
}
export function blockedCode(filter: {
  name: string;
  options?: Record<string, unknown> | undefined;
}) {
  const code = filterCode(filter.name, filter.options);
  return code && !codeAllowed(code) ? code : null;
}
