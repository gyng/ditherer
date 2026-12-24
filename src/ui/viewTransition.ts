import { flushSync } from "react-dom";
import { hasMotion } from "./spring";

/** Which rules in global.css apply: the whole page fades, or only the named parts move. */
type Kind = "page" | "parts";

let latest: ViewTransition | null = null;

/**
 * Makes a change and lets the browser animate between the two pictures. For changes of
 * layout only: the page holds still for a frame or two while the old one is captured.
 * `parts` keep their identity across the change; the rest of the page stays live.
 */
export const withViewTransition = (
  update: () => void,
  {
    kind = "parts",
    parts = [],
  }: { kind?: Kind; parts?: Array<HTMLElement | null | undefined> } = {},
) => {
  const root = document.documentElement;
  if (!document.startViewTransition || document.hidden || !hasMotion(root)) {
    update();
    return;
  }
  // Only one runs at a time, and two parts must never share a name.
  latest?.skipTransition();
  const named = parts.filter((part): part is HTMLElement => Boolean(part));
  named.forEach((part, index) => (part.style.viewTransitionName = `part-${index}`));
  root.dataset.transition = kind;
  const transition = document.startViewTransition(() => flushSync(update));
  latest = transition;
  const clear = () => {
    for (const part of named) part.style.viewTransitionName = "";
    if (latest !== transition) return;
    latest = null;
    delete root.dataset.transition;
  };
  // Skipped when a newer one starts or the tab is hidden, which rejects `ready`.
  transition.ready.catch(() => {});
  transition.finished.then(clear, clear);
};
