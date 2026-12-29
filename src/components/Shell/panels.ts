import type { IconName } from "@src/ui";

export const PANELS = [
  { panel: "filters", icon: "filters", label: "Filters", command: "filters-panel" },
  { panel: "layers", icon: "layers", label: "Layers", command: "layers-panel" },
  { panel: "history", icon: "history", label: "History", command: "history" },
  { panel: "mixer", icon: "mixer", label: "Mixer", command: "audio-chain" },
  { panel: "live", icon: "live", label: "Live", command: "live-panel" },
] as const satisfies readonly { panel: string; icon: IconName; label: string; command: string }[];
export type Panel = (typeof PANELS)[number]["panel"];
