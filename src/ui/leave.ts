import { hasMotion, quickMs } from "./spring";

const SPEED = 0.85;

/**
 * Fades out an element that is about to be unmounted. What fades is a copy that cannot
 * be used, so nothing waits for it. Call it while the element is still in the page.
 */
export const leave = (element: HTMLElement | null, to: Keyframe = {}) => {
  const parent = element?.parentElement;
  if (!element || !parent || !hasMotion(element)) return;
  const duration = quickMs(element) * SPEED;
  const ghost = element.cloneNode(true) as HTMLElement;
  const originals = [element, ...element.querySelectorAll<HTMLElement>("*")];
  const copies = [ghost, ...ghost.querySelectorAll<HTMLElement>("*")];
  const scrolled: [HTMLElement, number][] = [];
  originals.forEach((original, index) => {
    const copy = copies[index];
    copy.removeAttribute("id");
    // Shortcuts wait while a window is open, and this one is not.
    copy.removeAttribute("aria-modal");
    // Neither is part of a copy.
    if (original instanceof HTMLCanvasElement && original.width && original.height)
      (copy as HTMLCanvasElement).getContext("2d")?.drawImage(original, 0, 0);
    if (original.scrollTop) scrolled.push([copy, original.scrollTop]);
  });
  // What makes room for the original should not do so for its copy.
  delete ghost.dataset.docked;
  ghost.inert = true;
  ghost.ariaHidden = "true";
  ghost.style.animation = "none";
  ghost.style.pointerEvents = "none";
  queueMicrotask(() => {
    if (element.isConnected || !parent.isConnected) return;
    parent.append(ghost);
    for (const [copy, top] of scrolled) copy.scrollTop = top;
    const remove = () => ghost.remove();
    ghost
      .animate([{}, { ...to, opacity: 0 }], {
        duration,
        easing: "ease-in",
        fill: "forwards",
      })
      .finished.then(remove, remove);
  });
};
