import { memo, type RefObject } from "react";
import { Button } from "@src/ui";
import { cx } from "@src/ui/cx";
import type { Command } from "./commands";
import { CommandMenu } from "./CommandMenu";
import { ShareMenu } from "./ShareMenu";
import s from "./styles.module.css";

type BarActionsProps = {
  commands: Command[];
  onSlideshow: () => void;
  /** Opens or closes the mixer for the whole chain. */
  onMixer: () => void;
  mixerOpen: boolean;
  hasFilters: boolean;
  onExport: () => void;
  canExport: boolean;
  /** For what is not applied by itself. */
  apply: "none" | "ready" | "busy";
  onApply: () => void;
  menuButtonRef: RefObject<HTMLButtonElement | null>;
  menuOpen: boolean;
  onMenu: (open: boolean) => void;
  menuStart: string | null;
};

/** The right end of the bottom line. A playing video does not draw it again. */
export const BarActions = memo(function BarActions({
  commands,
  onSlideshow,
  onMixer,
  mixerOpen,
  hasFilters,
  onExport,
  canExport,
  apply,
  onApply,
  menuButtonRef,
  menuOpen,
  onMenu,
  menuStart,
}: BarActionsProps) {
  return (
    <div className={s.actions}>
      <div className={s.tools}>
        <Button className={s.quiet} onClick={() => onSlideshow()}>
          Slideshow
        </Button>
        <Button
          className={s.quiet}
          disabled={!hasFilters}
          aria-expanded={mixerOpen}
          onClick={() => onMixer()}
        >
          Mixer
        </Button>
        <ShareMenu commands={commands} className={cx(s.quiet, s.share, s.withIcon)} />
      </div>
      {apply === "none" ? null : (
        <Button onClick={() => onApply()} disabled={apply === "busy"}>
          {apply === "busy" ? "Applying…" : "Apply"}
        </Button>
      )}
      <Button className={s.quiet} onClick={() => onExport()} disabled={!canExport}>
        Export
      </Button>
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
