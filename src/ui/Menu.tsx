import { t } from "@src/i18n";
import { createPortal } from "react-dom";
import { createContext, useContext, useRef, useState } from "react";
import type { MouseEvent, ReactElement, ReactNode, RefObject } from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { cx } from "./cx";
import { usePortalContainer } from "./usePortalContainer";
import surface from "./surface.module.css";
import s from "./Menu.module.css";

const TriggerContext = createContext<RefObject<HTMLButtonElement | null> | null>(null);

export type MenuProps = {
  trigger: ReactElement;
  children: ReactNode;
  align?: "start" | "center" | "end" | undefined;
  label: string;
  onOpen?: () => void;
};

export const Menu = ({ trigger, children, align = "end", label, onOpen }: MenuProps) => {
  const container = usePortalContainer();
  const triggerRef = useRef<HTMLButtonElement>(null);
  return (
    <TriggerContext value={triggerRef}>
      {/* Non-modal, so an item can open a dialog without the two fighting over the page. */}
      <DropdownMenu.Root modal={false} onOpenChange={(open) => open && onOpen?.()}>
        <DropdownMenu.Trigger asChild ref={triggerRef}>
          {trigger}
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal container={container}>
          <DropdownMenu.Content
            data-part="surface"
            className={cx(surface.surface, s.content)}
            align={align}
            sideOffset={4}
            collisionPadding={8}
            loop
            aria-label={label}
            aria-labelledby={undefined}
            onCloseAutoFocus={(event) => {
              // Keep focus where a chosen item put it, such as a dialog or a field.
              const active = document.activeElement;
              if (active && active !== document.body) event.preventDefault();
            }}
          >
            {children}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </TriggerContext>
  );
};

type MenuPoint = { x: number; y: number; from: HTMLElement | null };

/**
 * For the menu of a right click. Call `open` in `onContextMenu`, and give
 * `at` to `ContextMenu`. With `data-long-press` around it, a long press opens it too. Leave that
 * out where holding drags.
 */
export const useContextMenu = <Target,>() => {
  const [at, setAt] = useState<(MenuPoint & { target: Target }) | null>(null);
  return {
    at,
    close: () => setAt(null),
    open: (event: MouseEvent, target: Target) => {
      const { target: element, currentTarget, nativeEvent } = event;
      if ((nativeEvent as globalThis.PointerEvent).pointerType === "touch") return;
      // Text has a menu of its own, with paste and spelling.
      if (element instanceof Element && element.closest("input:not([type='range']), textarea"))
        return;
      event.preventDefault();
      event.stopPropagation();
      const active = document.activeElement;
      const box = currentTarget.getBoundingClientRect();
      // From the keyboard there may be no place.
      const placed = event.clientX > 0 || event.clientY > 0;
      setAt({
        x: placed ? event.clientX : box.left + 16,
        y: placed ? event.clientY : box.top + 16,
        from: active instanceof HTMLElement ? active : null,
        target,
      });
    },
  };
};

/** The items of a `Menu`, opened where the pointer is. */
export const ContextMenu = ({
  at,
  onClose,
  label,
  children,
}: {
  at: MenuPoint;
  onClose: () => void;
  label: string;
  children: ReactNode;
}) => {
  const container = usePortalContainer();
  return (
    <DropdownMenu.Root
      // Afresh for another place, so that it moves there.
      key={`${at.x} ${at.y}`}
      modal={false}
      open
      onOpenChange={(open) => !open && onClose()}
    >
      {/* Not in a dialog, which moves as it opens and would be what `fixed` counts from. */}
      {createPortal(
        <DropdownMenu.Trigger asChild>
          <span className={s.point} style={{ left: at.x, top: at.y }} aria-hidden="true" />
        </DropdownMenu.Trigger>,
        document.body,
      )}
      <DropdownMenu.Portal container={container}>
        <DropdownMenu.Content
          data-part="surface"
          className={cx(surface.surface, s.content)}
          align="start"
          sideOffset={2}
          collisionPadding={8}
          loop
          aria-label={label}
          aria-labelledby={undefined}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            const active = document.activeElement;
            if (!active || active === document.body) at.from?.focus({ preventScroll: true });
          }}
        >
          {children}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
};

export type MenuItemProps = {
  onSelect: () => void;
  children: ReactNode;
  disabled?: boolean | undefined;
  danger?: boolean | undefined;
  shortcut?: string | undefined;
  keyHint?: string | undefined;
};

export const MenuItem = ({
  onSelect,
  children,
  disabled,
  danger,
  shortcut,
  keyHint,
}: MenuItemProps) => {
  const triggerRef = useContext(TriggerContext);
  return (
    <DropdownMenu.Item
      aria-description={keyHint}
      data-part="item"
      className={cx(surface.item, danger && s.danger)}
      disabled={disabled ?? false}
      onSelect={() => {
        // A dialog opened by this item returns focus to whatever had it: make that the trigger.
        triggerRef?.current?.focus();
        onSelect();
      }}
    >
      <span className={s.label}>{children}</span>
      {keyHint ? (
        <kbd aria-hidden="true" className={s.shortcut}>
          {keyHint}
        </kbd>
      ) : null}
      {shortcut ? <kbd className={s.shortcut}>{shortcut}</kbd> : null}
    </DropdownMenu.Item>
  );
};

// Radix parks focus on the parent menu when a pointer leaves an item.
// That includes a first move into the gap before a left-opening popup,
// when it hasn't seen the direction yet. Only the bare parent is safe:
// focusing a sibling item or anything outside still dismisses the popup.
const useSubmenu = () => {
  const trigger = useRef<HTMLDivElement>(null);
  const onFocusOutside = (event: Event) => {
    if (event.target === trigger.current?.closest('[role="menu"]')) event.preventDefault();
  };
  return { trigger, onFocusOutside };
};

/** One of several, in a menu of its own. The item shows the choice. */
export const MenuChoice = ({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  /** One that is `named`, as by a person, is not translated. */
  options: { value: string; label: string; named?: boolean }[];
  onChange: (value: string) => void;
}) => {
  const container = usePortalContainer();
  const chosen = options.find((option) => option.value === value);
  const submenu = useSubmenu();
  return (
    <DropdownMenu.Sub>
      <DropdownMenu.SubTrigger data-part="item" className={surface.item} ref={submenu.trigger}>
        <span className={s.label}>{label}</span>
        <span className={s.shortcut}>
          {chosen && (chosen.named ? chosen.label : t(chosen.label))}
        </span>
        <span className={s.more} aria-hidden="true" />
      </DropdownMenu.SubTrigger>
      <DropdownMenu.Portal container={container}>
        <DropdownMenu.SubContent
          onFocusOutside={submenu.onFocusOutside}
          data-part="surface"
          className={cx(surface.surface, surface.submenu, s.content, s.choices)}
          // On a phone there is no room beside it, so it goes partly over.
          sideOffset={window.innerWidth < 480 ? -56 : 4}
          alignOffset={-4}
          collisionPadding={8}
          loop
        >
          <DropdownMenu.RadioGroup value={value} onValueChange={onChange}>
            {options.map((option) => (
              <DropdownMenu.RadioItem
                key={option.value}
                value={option.value}
                data-part="item"
                className={cx(surface.item, s.choice)}
              >
                <span className={s.label}>{option.named ? option.label : t(option.label)}</span>
              </DropdownMenu.RadioItem>
            ))}
          </DropdownMenu.RadioGroup>
        </DropdownMenu.SubContent>
      </DropdownMenu.Portal>
    </DropdownMenu.Sub>
  );
};

/** More items in a menu of their own. */
export const MenuSub = ({ label, children }: { label: string; children: ReactNode }) => {
  const container = usePortalContainer();
  const submenu = useSubmenu();
  return (
    <DropdownMenu.Sub>
      <DropdownMenu.SubTrigger data-part="item" className={surface.item} ref={submenu.trigger}>
        <span className={s.label}>{label}</span>
        <span className={s.more} aria-hidden="true" />
      </DropdownMenu.SubTrigger>
      <DropdownMenu.Portal container={container}>
        <DropdownMenu.SubContent
          onFocusOutside={submenu.onFocusOutside}
          data-part="surface"
          className={cx(surface.surface, surface.submenu, s.content)}
          sideOffset={window.innerWidth < 480 ? -56 : 4}
          alignOffset={-4}
          collisionPadding={8}
          loop
        >
          {children}
        </DropdownMenu.SubContent>
      </DropdownMenu.Portal>
    </DropdownMenu.Sub>
  );
};

/** One of several, in the menu itself. */
export const MenuOptions = ({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  /** `mark` is a word beside the label, and `tip` explains it. */
  options: { value: string; label: string; lang?: string; mark?: string; tip?: string }[];
  onChange: (value: string) => void;
}) => (
  <DropdownMenu.RadioGroup value={value} onValueChange={onChange} aria-label={label}>
    {options.map((option) => (
      <DropdownMenu.RadioItem
        key={option.value}
        value={option.value}
        data-part="item"
        className={cx(surface.item, s.choice)}
      >
        <span className={s.label} lang={option.lang}>
          {t(option.label)}
        </span>
        {option.mark ? (
          <span className={s.shortcut} data-tip={option.tip}>
            {option.mark}
          </span>
        ) : null}
      </DropdownMenu.RadioItem>
    ))}
  </DropdownMenu.RadioGroup>
);

export const MenuSeparator = () => <DropdownMenu.Separator className={s.separator} />;
