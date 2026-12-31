import type { ReactElement, ReactNode, RefObject } from "react";
import * as RadixPopover from "@radix-ui/react-popover";
import { cx } from "./cx";
import { usePortalContainer } from "./usePortalContainer";
import surface from "./surface.module.css";
import s from "./Popover.module.css";

export type PopoverProps = {
  trigger?: ReactElement | undefined;
  /** What to open beside when there is no trigger. A click on `within` does not close it. */
  anchor?:
    | { ref: RefObject<HTMLElement | null>; within: RefObject<HTMLElement | null> }
    | undefined;
  children: ReactNode;
  label: string;
  open?: boolean | undefined;
  onOpenChange?: ((open: boolean) => void) | undefined;
  align?: "start" | "center" | "end" | undefined;
  side?: "top" | "right" | "bottom" | "left" | undefined;
  /** Opened by hovering: focus stays where it is. */
  hovered?: boolean | undefined;
  /** Up to the edges, for a list that scrolls by itself. */
  flush?: boolean | undefined;
  onPointerEnter?: (() => void) | undefined;
  onPointerLeave?: (() => void) | undefined;
};

export const Popover = ({
  trigger,
  anchor,
  children,
  label,
  open,
  onOpenChange,
  align = "start",
  side = "bottom",
  hovered = false,
  flush = false,
  onPointerEnter,
  onPointerLeave,
}: PopoverProps) => {
  const container = usePortalContainer();
  return (
    <RadixPopover.Root
      {...(open !== undefined ? { open } : {})}
      {...(onOpenChange ? { onOpenChange } : {})}
    >
      {trigger ? <RadixPopover.Trigger asChild>{trigger}</RadixPopover.Trigger> : null}
      {anchor ? <RadixPopover.Anchor virtualRef={anchor.ref as RefObject<HTMLElement>} /> : null}
      <RadixPopover.Portal container={container}>
        <RadixPopover.Content
          data-part="surface"
          className={cx(surface.surface, s.content, flush && s.flush)}
          align={align}
          side={side}
          sideOffset={4}
          collisionPadding={8}
          aria-label={label}
          onPointerEnter={onPointerEnter}
          onPointerLeave={onPointerLeave}
          onOpenAutoFocus={(event) => hovered && event.preventDefault()}
          onCloseAutoFocus={(event) => {
            if (hovered || anchor) event.preventDefault();
            // Unless something else was clicked meanwhile.
            if (anchor && document.activeElement === document.body) anchor.ref.current?.focus();
          }}
          onInteractOutside={(event) => {
            if (anchor?.within.current?.contains(event.target as Node)) event.preventDefault();
          }}
        >
          {children}
        </RadixPopover.Content>
      </RadixPopover.Portal>
    </RadixPopover.Root>
  );
};
