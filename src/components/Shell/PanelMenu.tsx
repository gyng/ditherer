import { memo, type CSSProperties, type Ref } from "react";
import { IconButton, type IconName } from "@src/ui";
import { useShortcuts, withKey } from "utils/shortcuts";
import s from "./styles.module.css";

export type Panel = "filters" | "layers" | "history" | "live";
const PANELS: { panel: Panel; icon: IconName; label: string }[] = [
  { panel: "filters", icon: "filters", label: "Filters" },
  { panel: "layers", icon: "layers", label: "Layers" },
  { panel: "history", icon: "history", label: "History" },
  { panel: "live", icon: "live", label: "Live" },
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
        style={{ "--at": PANELS.findIndex(({ panel }) => panel === open) } as CSSProperties}
        aria-hidden="true"
      />
      {PANELS.map(({ panel, icon, label }) => (
        <IconButton
          key={panel}
          icon={icon}
          label={label}
          tip={panel === "live" ? withKey(label, "live-panel") : label}
          className={s.panelButton}
          data-tip-side="left"
          aria-expanded={open === panel}
          onClick={() => onOpen(panel)}
        />
      ))}
    </nav>
  );
});
