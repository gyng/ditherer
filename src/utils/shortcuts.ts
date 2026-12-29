import { useSyncExternalStore } from "react";

/**
 * Every shortcut there is, by the id of the command in `Shell/commands.ts` it runs. A combination is
 * written as "Mod+Shift+Z", where Mod is Command on a Mac and Ctrl elsewhere.
 */
type Shortcut = {
  id: string;
  label: string;
  keys: string[];
  /** Also while something is typed. */
  typing?: boolean;
};
export const SHORTCUT_GROUPS: { label: string; shortcuts: Shortcut[] }[] = [
  {
    label: "File",
    shortcuts: [
      { id: "new-canvas", label: "New canvas", keys: ["Shift+N"] },
      { id: "open", label: "Open file", keys: ["Mod+O"], typing: true },
      { id: "camera", label: "Use the camera", keys: ["Shift+V"] },
      { id: "export", label: "Export", keys: ["Mod+S"], typing: true },
      { id: "copy-image", label: "Copy image", keys: ["Mod+C"] },
      { id: "project-file", label: "Save project to a file", keys: ["Mod+Shift+S"], typing: true },
      { id: "batch", label: "Export many pictures", keys: ["Shift+E"] },
      { id: "separations", label: "Print separations", keys: ["Shift+I"] },
      { id: "drawings", label: "Projects", keys: ["Shift+O"] },
      { id: "project-close", label: "Close project", keys: [] },
      { id: "project-file-as", label: "Save project as", keys: [] },
      { id: "project-pictures", label: "Export all pictures", keys: [] },
      { id: "link", label: "Copy link to filters", keys: [] },
      { id: "resize", label: "Resize picture", keys: [] },
      { id: "import-json", label: "Import project JSON", keys: [] },
      { id: "export-json", label: "Export project JSON", keys: [] },
      { id: "output-to-input", label: "Use result as source", keys: [] },
      { id: "camera-switch", label: "Switch camera", keys: [] },
      { id: "camera-mirror", label: "Mirror the camera", keys: [] },
      { id: "picture-previous", label: "Previous picture of the project", keys: ["PageUp"] },
      { id: "picture-next", label: "Next picture of the project", keys: ["PageDown"] },
    ],
  },
  {
    label: "Edit",
    shortcuts: [
      { id: "add-filter", label: "Add filter", keys: ["Alt+A"] },
      { id: "replace-filter", label: "Replace filter", keys: ["Alt+R"] },
      { id: "search-settings", label: "Search active filter settings", keys: ["Alt+S"] },
      { id: "add-branch", label: "Add a branch", keys: ["Alt+B"] },
      { id: "copy-filter", label: "Copy filter", keys: ["Alt+C"] },
      { id: "copy-filters", label: "Copy all filters", keys: ["Alt+Shift+C"] },
      { id: "paste-filter", label: "Paste filters", keys: ["Alt+V"] },
      { id: "copy-branch", label: "Copy branch", keys: [] },
      { id: "randomize-filter", label: "Randomize filter settings", keys: [] },
      { id: "random-chain", label: "Random chain", keys: [] },
      { id: "clear", label: "Clear chain", keys: [] },
      { id: "apply", label: "Apply chain", keys: [] },
      { id: "auto", label: "Apply automatically", keys: [] },
      { id: "duplicate-filter", label: "Duplicate filter", keys: ["Alt+Shift+D"] },
      { id: "reset-filter", label: "Reset filter", keys: ["Alt+Shift+R"] },
      { id: "undo", label: "Undo", keys: ["Mod+Z"] },
      { id: "redo", label: "Redo", keys: ["Mod+Shift+Z", "Mod+Y"] },
      { id: "history", label: "History", keys: ["Shift+H", "Alt+Shift+3"] },
      { id: "menu", label: "Menu", keys: ["/"] },
      { id: "command-bar", label: "Command bar", keys: ["Mod+K"] },
      { id: "looks", label: "Browse looks", keys: ["Shift+L"] },
      { id: "save-chain", label: "Save as a look", keys: ["Shift+B"] },
      { id: "random-look", label: "Random look", keys: ["Shift+R"] },
      { id: "cycle", label: "Cycle random chains", keys: [] },
      { id: "webmcp-toggle", label: "Toggle WebMCP", keys: [] },
      { id: "settings", label: "Settings", keys: ["Mod+,"] },
      { id: "startup-picture", label: "Startup picture", keys: [] },
      { id: "fade-filters", label: "Fade between filters", keys: [] },
      { id: "archive-palettes", label: "Show archived palettes", keys: [] },
      { id: "archive-filters", label: "Show archived filters", keys: [] },
      { id: "shortcuts", label: "Keyboard shortcuts", keys: ["?"] },
    ],
  },
  {
    label: "Processing",
    shortcuts: [
      { id: "fit-input", label: "Fit input to screen", keys: [] },
      { id: "keep-width", label: "Keep width for new files", keys: [] },
      { id: "grayscale", label: "Grayscale", keys: [] },
      { id: "gamma", label: "Gamma-correct", keys: [] },
      { id: "wasm", label: "WASM acceleration", keys: [] },
      { id: "webgpu", label: "WebGPU acceleration", keys: [] },
      { id: "webgl", label: "WebGL acceleration", keys: [] },
    ],
  },
  {
    label: "View",
    shortcuts: [
      { id: "filters-panel", label: "Filters panel", keys: ["Alt+Shift+1"] },
      { id: "layers-panel", label: "Layers panel", keys: ["Alt+Shift+2"] },
      { id: "toggle-panel", label: "Collapse or expand panel", keys: ["\\"] },
      { id: "filter-pictures", label: "Filter previews", keys: ["Alt+P"] },
      { id: "filter-compact", label: "Compact workspace", keys: [] },
      { id: "filter-numbers", label: "Show filter numbers", keys: [] },
      { id: "filter-eyes", label: "Always show filter visibility buttons", keys: [] },
      { id: "filter-timings", label: "Show filter timings", keys: [] },
      { id: "original", label: "Show original", keys: [] },
      { id: "zoom-in", label: "Zoom in", keys: ["=", "+"] },
      { id: "zoom-out", label: "Zoom out", keys: ["-"] },
      { id: "zoom-fit", label: "Fit", keys: ["0"] },
      { id: "zoom-actual", label: "Zoom to 100%", keys: ["1"] },
      { id: "fullscreen", label: "Fullscreen", keys: ["Shift+F"] },
      { id: "fullscreen-fill", label: "Fullscreen, fill screen", keys: [] },
      { id: "peek-step", label: "Compare filter (hold)", keys: ["Q"] },
      { id: "compare", label: "Compare", keys: ["C"] },
      { id: "side-by-side", label: "Side by side", keys: ["Shift+C"] },
      { id: "slideshow", label: "Slideshow", keys: ["Shift+P"] },
    ],
  },
  {
    label: "Live",
    shortcuts: [
      { id: "audio-chain", label: "Audio mixer", keys: ["Alt+Shift+4"] },
      { id: "audio-filter", label: "Audio mixer for a filter", keys: [] },
      { id: "live-reset-pads", label: "Replace stored pads", keys: [] },
      { id: "live-restore-pads", label: "Restore my pads", keys: [] },
      { id: "live-keep-set", label: "Keep this set", keys: [] },
      { id: "live-hold", label: "Stop automatic play", keys: [] },
      { id: "live-rotate", label: "Play assigned pads every four bars", keys: [] },
      { id: "live-lfo", label: "Cycle level over four beats", keys: [] },
      { id: "live-unlfo", label: "Remove level LFO", keys: [] },
      { id: "live-auto", label: "Follow source tempo", keys: [] },
      { id: "live-panel", label: "Live", keys: ["Shift+J", "Alt+Shift+5"] },
      { id: "live-window", label: "Open output", keys: [] },
      { id: "live-fullscreen", label: "Fullscreen output", keys: ["Shift+U"] },
      { id: "live-start", label: "Start show", keys: [] },
      { id: "live-end", label: "End show", keys: [] },
      { id: "live-close", label: "Close output", keys: [] },
      { id: "live-here", label: "Use this screen", keys: [] },
      { id: "live-surface", label: "Add projection surface", keys: [] },
      { id: "live-undo-map", label: "Undo projection mapping", keys: [] },
      { id: "live-reset-map", label: "Reset projection mapping", keys: [] },
      { id: "live-section-next", label: "Next section", keys: ["Shift+PageDown"] },
      { id: "live-section-previous", label: "Previous section", keys: ["Shift+PageUp"] },
      { id: "live-section-jump", label: "Jump to section", keys: ["Shift+Enter"] },
      { id: "live-section-stop", label: "Stop setlist", keys: [] },
      { id: "live-section-check", label: "Check setlist", keys: [] },
      { id: "live-learn-tempo", label: "Learn tempo on MIDI", keys: [] },
      { id: "live-midi", label: "Connect or disconnect MIDI", keys: [] },
      { id: "live-blackout", label: "Blackout", keys: ["2"] },
      { id: "live-freeze", label: "Freeze", keys: ["3"] },
      { id: "live-safe", label: "Safe look", keys: ["4"] },
      { id: "live-takeover", label: "Take over", keys: ["5"] },
      { id: "live-tap", label: "Tap tempo", keys: ["6"] },
      { id: "live-clock", label: "Start or stop clock", keys: [] },
      { id: "live-downbeat", label: "Downbeat", keys: [] },
      { id: "live-earlier", label: "Nudge back", keys: [] },
      { id: "live-later", label: "Nudge ahead", keys: [] },
      { id: "live-add", label: "Add file to live bin", keys: [] },
      { id: "live-camera", label: "Open live camera", keys: [] },
      { id: "live-screen", label: "Open live screen capture", keys: [] },
      { id: "live-save-set", label: "Save live set", keys: [] },
      { id: "live-load-set", label: "Load live set", keys: [] },
      { id: "live-cut-A", label: "Cut to A", keys: [] },
      { id: "live-cut-B", label: "Cut to B", keys: [] },
      { id: "live-mix", label: "Auto mix", keys: [] },
      { id: "live-learn-fader", label: "Learn crossfader on MIDI", keys: [] },
      ...Array.from({ length: 8 }, (_, i) => ({
        id: "live-cue-" + (i + 1),
        label: "Cue pad " + (i + 1) + " to waiting deck",
        keys: [],
      })),
      { id: "live-editor", label: "Return to editor picture", keys: [] },
      ...Array.from({ length: 8 }, (_, i) => ({
        id: "live-pad-" + (i + 1),
        label: "Play pad " + (i + 1),
        keys: ["Alt+" + (i + 1)],
      })),
      { id: "live-remember", label: "Set safe look", keys: [] },
    ],
  },
  {
    label: "Playback",
    shortcuts: [
      { id: "play", label: "Play or pause", keys: ["K"] },
      { id: "frame-previous", label: "Previous frame", keys: [","] },
      { id: "frame-next", label: "Next frame", keys: ["."] },
      { id: "mute", label: "Mute", keys: ["Shift+M"] },
      { id: "mark-start", label: "Set start here", keys: ["I"] },
      { id: "mark-end", label: "Set end here", keys: ["O"] },
      { id: "clear-marks", label: "Clear marks", keys: [] },
    ],
  },
  {
    label: "Drawing tools",
    shortcuts: [
      { id: "tool-move", label: "Move", keys: ["V"] },
      { id: "tool-select", label: "Select", keys: ["A"] },
      { id: "crop-selection", label: "Crop to selection", keys: [] },
      { id: "bling", label: "Bling it", keys: [] },
      { id: "tool-brush", label: "Brush", keys: ["B"] },
      { id: "tool-pencil", label: "Pencil", keys: ["P"] },
      { id: "tool-area", label: "Filter brush", keys: ["F"] },
      { id: "tool-eraser", label: "Eraser", keys: ["E"] },
      { id: "tool-fill", label: "Fill", keys: ["G"] },
      { id: "tool-line", label: "Line", keys: ["L"] },
      { id: "tool-box", label: "Rectangle", keys: ["R"] },
      { id: "tool-text", label: "Text", keys: ["T"] },
      { id: "tool-sticker", label: "Stickers", keys: ["S"] },
      { id: "smudge", label: "Smudge", keys: ["U"] },
      { id: "dither-brush", label: "Dither brush", keys: ["Shift+D"] },
    ],
  },
  {
    label: "Drawing",
    shortcuts: [
      { id: "draw", label: "Paint and text", keys: ["D"] },
      { id: "select-all", label: "Select all", keys: ["Mod+A"] },
      { id: "cut-piece", label: "Cut", keys: ["Mod+X"] },
      { id: "delete-piece", label: "Delete", keys: ["Delete", "Backspace"] },
      { id: "brush-smaller", label: "Smaller brush", keys: ["["] },
      { id: "brush-larger", label: "Larger brush", keys: ["]"] },
      { id: "mirror", label: "Mirror", keys: ["M"] },
      { id: "animate", label: "Animate frame by frame", keys: ["Shift+A"] },
      { id: "frame-add", label: "Add frame", keys: ["N"] },
    ],
  },
];
const ALL = SHORTCUT_GROUPS.flatMap(({ shortcuts }) => shortcuts);
const byId = new Map(ALL.map((shortcut) => [shortcut.id, shortcut]));

/** The browser or the system takes these before a page can. */
const TAKEN = ["Mod+N", "Mod+T", "Mod+W", "Mod+Q", "Mod+Shift+N", "Mod+Shift+T", "Mod+Shift+W"];
/** They belong to what has the focus. */
const FOCUS_KEYS = /^(Shift\+)?(Tab|Enter|Escape| |Space|Arrow\w+|Backspace|Delete)$/;
/** The browser needs them for text and for the page itself. */
const TEXT_KEYS = ["Mod+V", "Mod+X", "Mod+A"];

const STORAGE_KEY = "ditherer-shortcuts";
export const IS_MAC =
  typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

const FORMER_IDS: Record<string, string> = {
  theme: "settings",
  "frame-play": "play",
  "export-json": "project-file",
};

const read = (): Record<string, string[]> => {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
    if (typeof saved !== "object" || saved === null) return {};
    const own: Record<string, string[]> = Object.fromEntries(
      Object.entries(saved)
        .map(([id, keys]): [string, unknown] => [FORMER_IDS[id] ?? id, keys])
        .filter(
          (entry): entry is [string, string[]] =>
            byId.has(entry[0]) &&
            Array.isArray(entry[1]) &&
            entry[1].every((key) => typeof key === "string"),
        ),
    );
    // A default that came later leaves a key to the command that a person gave it to.
    const given = new Set(Object.values(own).flat());
    for (const { id, keys } of ALL)
      if (!(id in own) && keys.some((key) => given.has(key)))
        own[id] = keys.filter((key) => !given.has(key));
    return own;
  } catch {
    return {};
  }
};

let changed: Record<string, string[]> | null = null;
const listeners = new Set<() => void>();
const current = () => (changed ??= read());
const store = (next: Record<string, string[]>) => {
  changed = next;
  try {
    if (Object.keys(next).length === 0) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Without storage the change lasts until the page closes.
  }
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export const keysOf = (id: string) => current()[id] ?? byId.get(id)?.keys ?? [];
export const isChanged = (id: string) => id in current();
/** Draws again when a shortcut changes. */
export const useShortcuts = () => useSyncExternalStore(subscribe, current, current);

type Press = Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">;

/** The combination of a key press, or null while only Shift and the like are held. */
export const comboOf = ({ key, code, ctrlKey, metaKey, altKey, shiftKey }: Press) => {
  if (
    ["Shift", "Control", "Alt", "Meta", "Dead", "Process", "CapsLock", "Unidentified"].includes(key)
  )
    return null;
  // With Alt, a Mac gives another character than the one on the key.
  const letter = altKey ? /^(?:Key|Digit)(.)$/.exec(code)?.[1] : undefined;
  const name = letter ?? (key.length === 1 ? key.toUpperCase() : key);
  // Shift is already in a sign such as "?".
  const showsShift = shiftKey && (name.length > 1 || /[A-Z]/.test(name) || Boolean(letter));
  return [
    ctrlKey || metaKey ? "Mod" : "",
    altKey ? "Alt" : "",
    showsShift ? "Shift" : "",
    name === " " ? "Space" : name,
  ]
    .filter(Boolean)
    .join("+");
};

const NAMES: Record<string, string> = IS_MAC
  ? { Mod: "⌘", Alt: "⌥", Shift: "⇧" }
  : { Mod: "Ctrl", Alt: "Alt", Shift: "Shift" };
/** What people call the keys of a combination, to search for it. */
export const spokenCombo = (combo: string) =>
  combo
    .replace("Mod+", IS_MAC ? "Command Cmd " : "Control Ctrl ")
    .replace("Alt+", IS_MAC ? "Option Alt " : "Alt ")
    .replace("Shift+", "Shift ");
export const comboLabel = (combo: string) => {
  const held = combo.match(/^(?:(?:Mod|Alt|Shift)\+)*/)?.[0] ?? "";
  const names = held.split("+").filter(Boolean);
  const key = combo.slice(held.length);
  return IS_MAC
    ? [...names.map((name) => NAMES[name]), key].join("")
    : [...names.map((name) => NAMES[name]), key].join("+");
};
/** The first key of a command, as menus show it. */
export const shortcutLabel = (id: string) => {
  const [first] = keysOf(id);
  return first ? comboLabel(first) : undefined;
};
/** What a button does, and its key. Call `useShortcuts` where this is shown. */
export const withKey = (label: string, id: string) => {
  const key = keysOf(id).map(comboLabel).join(" / ");
  return key ? `${label} (${key})` : label;
};
/** For `aria-keyshortcuts`. */
export const ariaKeys = (id: string) =>
  keysOf(id)
    .flatMap((combo) =>
      combo.startsWith("Mod+")
        ? [combo.replace("Mod", "Control"), combo.replace("Mod", "Meta")]
        : [combo],
    )
    .join(" ") || undefined;

export const findShortcut = (combo: string) => ALL.find(({ id }) => keysOf(id).includes(combo));

/** Why a combination cannot be used, or null if it can. */
export const refusalOf = (combo: string, id?: string) => {
  // Fields and lists take these first, so a command may have the ones it came with.
  if (id && byId.get(id)?.keys.includes(combo)) return null;
  if (FOCUS_KEYS.test(combo)) return "That key is needed to move around the page";
  if (TAKEN.includes(combo)) return "The browser keeps that one for itself";
  if (TEXT_KEYS.includes(combo)) return "That one is needed for text";
  return null;
};

/** A command that lost keys to another, and which. */
type Loss = { id: string; label: string; keys: string[] };
/** Gives a command these keys, and takes them from the commands that had them, which it returns. */
const give = (id: string, keys: string[]) => {
  const next = { ...current(), [id]: keys };
  const before = ALL.filter((one) => one.id !== id).flatMap((one): Loss[] => {
    const lost = keysOf(one.id).filter((key) => keys.includes(key));
    return lost.length > 0 ? [{ id: one.id, label: one.label, keys: lost }] : [];
  });
  for (const one of before) next[one.id] = keysOf(one.id).filter((key) => !keys.includes(key));
  // Those that are as they came are not kept, so that a later default reaches them.
  for (const one of Object.keys(next))
    if (next[one].join(" ") === byId.get(one)?.keys.join(" ")) delete next[one];
  store(next);
  return before;
};
export const setShortcut = (id: string, combo: string | null) => give(id, combo ? [combo] : []);
/** Back to the keys it came with. */
export const resetShortcut = (id: string) => give(id, byId.get(id)?.keys ?? []);

export const resetShortcuts = () => store({});
