export type Workspace = { compact: boolean; numbers: boolean; eyes: boolean };
export type Picker = {
  search: () => void;
  branch: () => void;
  add: () => void;
  replace: () => void;
};

// An absent choice follows the viewport. Both saved booleans override it.
export function readWorkspace(): Omit<Workspace, "compact"> & { compact?: boolean } {
  try {
    const saved = JSON.parse(localStorage.getItem("ditherer-workspace") ?? "{}");
    return {
      ...(typeof saved?.compact === "boolean" ? { compact: saved.compact } : {}),
      numbers: saved?.numbers === true,
      eyes: saved?.eyes === true,
    };
  } catch {
    return { numbers: false, eyes: false };
  }
}

export function rememberScroll(element: HTMLElement | null, key: string) {
  if (!element) return;
  const storageKey = "ditherer-scroll-" + key;
  try {
    element.scrollTop = Number(localStorage.getItem(storageKey));
  } catch {
    /* Storage is optional. */
  }
  let position = element.scrollTop;
  const track = () => {
    position = element.scrollTop;
  };
  element.addEventListener("scroll", track);
  const save = () => {
    try {
      localStorage.setItem(storageKey, String(position));
    } catch {
      /* Storage is optional. */
    }
  };
  window.addEventListener("pagehide", save);
  return () => {
    save();
    element.removeEventListener("scroll", track);
    window.removeEventListener("pagehide", save);
  };
}
