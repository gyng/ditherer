export const liveTabs = ["Play", "Sound", "Media", "Setup"] as const;
export type LiveTab = (typeof liveTabs)[number];
export const TAB_LABELS: Record<LiveTab, string> = {
  Play: "Play##tab for performing",
  Sound: "Sound",
  Media: "Media",
  Setup: "Setup",
};
export const liveTab = (value: string | null) => liveTabs.find((t) => t === value) ?? "Play";

const key = "ditherer.live.tab";
export function readLiveTab(): LiveTab {
  try {
    return liveTab(localStorage.getItem(key));
  } catch {
    return "Play";
  }
}
export function rememberLiveTab(tab: LiveTab) {
  try {
    localStorage.setItem(key, tab);
  } catch {
    // Private storage may be unavailable. The current panel still works.
  }
}

// Safety, fullscreen and closing controls leave the operator in place.
export function tabForCommand(id: string): LiveTab | undefined {
  if (["blackout", "safe", "freeze", "takeover", "fullscreen", "end", "close", "here"].includes(id))
    return;
  if (
    ["window", "surface", "undo-map", "reset-map", "midi", "learn-tempo", "remember"].includes(id)
  )
    return "Setup";
  if (["lfo", "unlfo", "auto", "tap", "clock", "downbeat", "earlier", "later"].includes(id))
    return "Sound";
  if (
    [
      "add",
      "camera",
      "screen",
      "save-set",
      "load-set",
      "reset-pads",
      "restore-pads",
      "keep-set",
    ].includes(id)
  )
    return "Media";
  return "Play";
}
