import { memo, type CSSProperties, type Ref } from "react";
import { IconButton, type IconName } from "@src/ui";
import { useShortcuts, withKey } from "utils/shortcuts";
import s from "./styles.module.css";

export type Panel = "filters" | "layers" | "history" | "mixer" | "live";
const PANELS: { panel: Panel; icon: IconName; label: string; command?: string }[] = [
  { panel: "filters", icon: "filters", label: "Filters" },
  { panel: "layers", icon: "layers", label: "Layers" },
  { panel: "history", icon: "history", label: "History" },
  { panel: "mixer", icon: "mixer", label: "Mixer", command: "audio-chain" },
  { panel: "live", icon: "live", label: "Live", command: "live-panel" },
];

/** At the right edge: what the column beside the picture shows. */
export const PanelMenu = memo(function PanelMenu({
  open,
  onOpen,
  rootRef,
}: {
  open: Panel | null;
  onOpen: (panel: Panel) => void;
  rootRef: Ref<HTMLElement>;
}) {
  useShortcuts();
  return (
    <nav ref={rootRef} className={s.panels} data-part="panels" aria-label="Panels">
      {/* Glides to the open one. */}
      <span
        className={s.panelMark}
        data-shown={open !== null}
        style={
          {
            "--at": PANELS.findIndex(({ panel }) => panel === open),
            "--last": PANELS.length - 1,
          } as CSSProperties
        }
        aria-hidden="true"
      />
      {PANELS.map(({ panel, icon, label, command }) => (
        <IconButton
          key={panel}
          icon={icon}
          label={label}
          tip={command ? withKey(label, command) : label}
          className={s.panelButton}
          data-tip-side="left"
          aria-expanded={open === panel}
          onClick={() => onOpen(panel)}
        />
      ))}
    </nav>
  );
});
