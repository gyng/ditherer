import { t } from "@src/i18n";
import { useLayoutEffect, useRef, useState } from "react";
import type { ReactNode, RefObject } from "react";
import * as RadixDialog from "@radix-ui/react-dialog";
import useMediaQuery from "@src/hooks/useMediaQuery";
import { cx } from "./cx";
import { IconButton } from "./IconButton";
import { leave } from "./leave";
import { usePortalContainer } from "./usePortalContainer";
import { Heading } from "./Heading";
import s from "./Dialog.module.css";

export type DialogProps = {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  size?: "small" | "medium" | "large" | undefined;
  initialFocusRef?: RefObject<HTMLElement | null> | undefined;
  /** False hides Close and ignores Escape and clicks outside. */
  dismissible?: boolean | undefined;
  /** On wide screens, sits at the right edge and leaves the page visible and usable. */
  docked?: boolean | undefined;
};

/** Narrow screens, where a dialog comes up from the bottom. */
const SHEET_QUERY = "(max-width: 960px)";
const DOCKED_DIALOG_QUERY = "(min-width: 961px)";

/** Open for as long as it is mounted. */
export const Dialog = ({
  title,
  onClose,
  children,
  footer,
  size = "medium",
  initialFocusRef,
  dismissible = true,
  docked = false,
}: DialogProps) => {
  const container = usePortalContainer();
  const wide = useMediaQuery(DOCKED_DIALOG_QUERY);
  const modal = !(docked && wide);
  // Radix only returns focus to its own trigger, which these dialogs do not have.
  const [opener] = useState(() => document.activeElement);
  const contentRef = useRef<HTMLDivElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  // Runs before what is inside goes away.
  useLayoutEffect(
    () => () => {
      const content = contentRef.current;
      leave(overlayRef.current);
      leave(
        content,
        content?.dataset.docked
          ? { translate: "24px 0" }
          : window.matchMedia?.(SHEET_QUERY).matches
            ? { translate: "0 32px" }
            : { scale: 0.97 },
      );
    },
    [],
  );
  return (
    <RadixDialog.Root open modal={modal} onOpenChange={(open) => !open && dismissible && onClose()}>
      <RadixDialog.Portal container={container}>
        {modal ? <RadixDialog.Overlay ref={overlayRef} className={s.overlay} /> : null}
        <RadixDialog.Content
          ref={contentRef}
          data-part="dialog"
          data-docked={modal ? undefined : true}
          aria-modal={modal ? true : undefined}
          className={cx(s.content, modal ? s[size] : s.docked)}
          aria-describedby={undefined}
          onEscapeKeyDown={(event) => {
            // For what takes Escape for itself, such as a name that is being edited.
            if (event.target instanceof Element && event.target.closest("[data-own-escape]"))
              event.preventDefault();
          }}
          onInteractOutside={(event) => {
            if (!modal) event.preventDefault();
          }}
          onOpenAutoFocus={(event) => {
            if (!initialFocusRef?.current) return;
            event.preventDefault();
            initialFocusRef.current.focus();
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            // A command can already have focused its next dialog or picker.
            if (document.activeElement === document.body && opener instanceof HTMLElement)
              opener.focus();
          }}
        >
          <header data-part="dialog-header" className={s.header}>
            <RadixDialog.Title asChild>
              <Heading data-part="dialog-title">{title}</Heading>
            </RadixDialog.Title>
            {/* Hidden and not removed, so that the header keeps its height. */}
            <RadixDialog.Close asChild>
              <IconButton
                icon="close"
                label={t("Close")}
                disabled={!dismissible}
                className={dismissible ? undefined : s.away}
              />
            </RadixDialog.Close>
          </header>
          <div data-part="dialog-body" className={s.body}>
            {children}
          </div>
          {footer ? (
            <div data-part="dialog-footer" className={s.footer}>
              {footer}
            </div>
          ) : null}
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
};
