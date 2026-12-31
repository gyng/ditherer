import { t, useLanguage } from "@src/i18n";
import { memo, type CSSProperties, type Ref } from "react";
import { PANELS, type Panel } from "./panels";
import { IconButton } from "@src/ui";
import { useShortcuts, withKey } from "utils/shortcuts";
import s from "./styles.module.css";

/** At the right edge: what the column beside the picture shows. */
export const PanelMenu = memo(function PanelMenu({
  open,
  onOpen,
  expanded,
  onToggle,
  rootRef,
}: {
  open: Panel | null;
  expanded: boolean;
  onToggle: () => void;
  onOpen: (panel: Panel) => void;
  rootRef: Ref<HTMLElement>;
}) {
  useLanguage();
  useShortcuts();
  const label = expanded ? t("Collapse panel") : t("Expand panel");
  return (
    <nav ref={rootRef} className={s.panels} data-part="panels" aria-label={t("Panels")}>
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
          label={t(label)}
          tip={withKey(t(label), command)}
          className={s.panelButton}
          data-tip-side="left"
          aria-expanded={open === panel}
          onClick={() => onOpen(panel)}
        />
      ))}
      <IconButton
        icon="foldPanel"
        label={label}
        tip={withKey(label, "toggle-panel")}
        data-tip-side="left"
        data-expanded={expanded}
        className={s.fold}
        onClick={onToggle}
      />
    </nav>
  );
});
