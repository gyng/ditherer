import { t, useLanguage } from "@src/i18n";
import { withKey, useShortcuts } from "utils/shortcuts";
import { memo, type RefObject } from "react";
import { Button } from "@src/ui";
import type { Command } from "./commands";
import { LanguageMenu } from "./LanguageMenu";
import { CommandMenu } from "./CommandMenu";
import s from "./styles.module.css";

type BarActionsProps = {
  commands: Command[];
  onExport: () => void;
  canExport: boolean;
  /** For what is not applied by itself. */
  apply: "none" | "ready" | "busy";
  onApply: () => void;
  menuButtonRef: RefObject<HTMLButtonElement | null>;
  menuOpen: boolean;
  onMenu: (open: boolean) => void;
  menuStart: string | null;
  say: (notice: string) => void;
};

/** The right end of the bottom line. A playing video does not draw it again. */
export const BarActions = memo(function BarActions({
  commands,
  onExport,
  canExport,
  apply,
  onApply,
  menuButtonRef,
  menuOpen,
  onMenu,
  menuStart,
  say,
}: BarActionsProps) {
  useLanguage();
  useShortcuts();
  return (
    <div className={s.actions}>
      {apply === "none" ? null : (
        <Button
          data-tip={withKey(t("Apply chain"), "apply")}
          onClick={() => onApply()}
          disabled={apply === "busy"}
        >
          {apply === "busy" ? t("Applying…") : t("Apply")}
        </Button>
      )}
      <Button
        className={s.quiet}
        data-tip={withKey(t("Export"), "export")}
        onClick={() => onExport()}
        disabled={!canExport}
      >
        {t("Export")}
      </Button>
      <LanguageMenu say={say} />
      <CommandMenu
        commands={commands}
        triggerRef={menuButtonRef}
        open={menuOpen}
        onOpenChange={onMenu}
        start={menuStart}
      />
    </div>
  );
});
