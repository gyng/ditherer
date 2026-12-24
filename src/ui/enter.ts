/** Ref that marks an element while its entry animation runs. */
export const enter = (node: HTMLElement | null) => {
  if (!node) return;
  node.dataset.entering = "";
  const done = (event: Event) => {
    if (event.target === node) delete node.dataset.entering;
  };
  node.addEventListener("animationend", done);
  node.addEventListener("animationcancel", done);
};
