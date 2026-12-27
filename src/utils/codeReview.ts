import { allowCode, blockedCode, codeAllowed, type SourceCode } from "@gyng/ditherer-filters";

type Review = SourceCode & { origin: string };
let pending: Review | null = null;
const listeners = new Set<() => void>();
export const reviewPending = () => pending;
export function subscribeReview(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function publish(next: Review | null) {
  pending = next;
  for (const listener of listeners) listener();
}
export function dismissReview() {
  publish(null);
}
export function approve(code: SourceCode) {
  allowCode(code);
  if (pending && codeAllowed(pending)) dismissReview();
}

// Only a person's review button can approve a request. Never queue the
// operation behind it. The caller must ask again after approval.
export function requireReview(
  steps: readonly { filter: Parameters<typeof blockedCode>[0] }[],
  origin = "agent",
) {
  for (const { filter } of steps) {
    const code = blockedCode(filter);
    if (!code) continue;
    if (code.text.length > 16384) throw new Error("Code is limited to 16384 characters");
    if (!pending) publish({ ...code, origin });
    throw new Error(code.kind + " off. Ask the person to review code in Live and retry.");
  }
}
