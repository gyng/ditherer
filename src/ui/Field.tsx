import { t } from "@src/i18n";
import { createContext, useContext, useEffect, useId, useRef, useState } from "react";
import type { ComponentProps, PointerEvent, ReactNode } from "react";
import { Button } from "./Button";
import { cx } from "./cx";
import { Heading } from "./Heading";
import { Icon } from "./Icon";
import { Popover } from "./Popover";
import s from "./Field.module.css";

const DescriptionContext = createContext<string | undefined>(undefined);

/** Id of the enclosing Field's hint, for the control's `aria-describedby`. */
export const useFieldDescription = () => useContext(DescriptionContext);

const HOVER_OPEN_MS = 400;
/** Long enough to cross the gap between the label and its explanation. */
const HOVER_CLOSE_MS = 120;

/** An explanation that shows while a mouse rests on its label, and stays once clicked. */
const useExplanation = (hoverable: boolean) => {
  const [open, setOpen] = useState<false | "hovered" | "clicked">(false);
  const timer = useRef(0);
  const enteredAt = useRef<[number, number] | null>(null);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const later = (next: typeof open, ms: number) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(
      () => setOpen((current) => (current === "clicked" ? current : next)),
      ms,
    );
  };
  const close = () => later(false, HOVER_CLOSE_MS);
  return {
    open: open !== false,
    onOpenChange: (next: boolean) => {
      window.clearTimeout(timer.current);
      setOpen(next && "clicked");
    },
    popover: {
      hovered: open === "hovered",
      onPointerEnter: () => window.clearTimeout(timer.current),
      onPointerLeave: close,
    },
    label: {
      onPointerEnter: (event: PointerEvent) => {
        if (!hoverable || event.pointerType !== "mouse") return;
        window.clearTimeout(timer.current);
        // Layout can move the label under a stationary mouse, even sending a pointermove.
        enteredAt.current = [event.screenX, event.screenY];
      },
      onPointerMove: (event: PointerEvent) => {
        const start = enteredAt.current;
        if (!start || event.pointerType !== "mouse") return;
        if (event.screenX === start[0] && event.screenY === start[1]) return;
        enteredAt.current = null;
        if (!open && hoverable) later("hovered", HOVER_OPEN_MS);
      },
      onPointerLeave: close,
      onClick: (event: { preventDefault: () => void }) => {
        enteredAt.current = null;
        window.clearTimeout(timer.current);
        if (open !== "hovered") return;
        // A click would close it, but the text was only just asked for.
        event.preventDefault();
        setOpen("clicked");
      },
    },
  };
};

/** Section help uses the same hover, tap and keyboard behavior as field hints. */
export const InfoHeading = ({ label, hint }: { label: string; hint: string }) => {
  const { open, onOpenChange, popover, label: trigger } = useExplanation(true);
  return (
    <Heading aria-label={label}>
      <Popover
        label={t("About {label}", { label })}
        open={open}
        onOpenChange={onOpenChange}
        {...popover}
        trigger={
          <button
            type="button"
            className={cx(s.labelButton, s.infoHeading)}
            aria-label={t("About {label}", { label })}
            {...trigger}
          >
            {label}
            <Icon name="info" />
          </button>
        }
      >
        <div className={s.about}>
          <p>{hint}</p>
        </div>
      </Popover>
    </Heading>
  );
};

export type FieldProps = {
  /** Visible label. The control still needs its own accessible `label`. */
  label: string;
  children: ReactNode;
  /** Explanation, opened from the label. */
  hint?: string | undefined;
  /** Pass only while the value differs from its default. */
  onReset?: (() => void) | undefined;
  /** Something more to do with it, offered with the explanation. */
  extra?: { label: string; run: () => void } | undefined;
  /** Puts the control under the label, at full width. */
  stacked?: boolean | undefined;
};

export const Field = ({ label, children, hint, onReset, extra, stacked }: FieldProps) => {
  const hintId = useId();
  const { open, onOpenChange, popover, label: labelProps } = useExplanation(Boolean(hint));
  const controlRef = useRef<HTMLDivElement>(null);
  return (
    <DescriptionContext value={hint ? hintId : undefined}>
      <div data-part="field" className={cx(s.field, stacked && s.stacked)}>
        <div className={s.heading}>
          {hint || onReset || extra || open ? (
            <Popover
              label={t("About {label}", { label })}
              open={open}
              onOpenChange={onOpenChange}
              {...popover}
              trigger={
                <button
                  type="button"
                  data-part="field-label"
                  className={cx(s.label, s.labelButton)}
                  {...labelProps}
                >
                  <span className={s.labelText}>{label}</span>
                  {hint ? <Icon name="info" /> : null}
                </button>
              }
            >
              <div className={s.about}>
                {hint ? <p>{hint}</p> : null}
                <div className={s.choices}>
                  {onReset ? (
                    <Button
                      aria-label={t("Reset {label}", { label })}
                      onClick={() => {
                        onReset();
                        onOpenChange(false);
                        // Without a hint the label stops being a button, so it cannot take focus back.
                        if (!hint)
                          controlRef.current
                            ?.querySelector<HTMLElement>("button, input, textarea, [tabindex='0']")
                            ?.focus();
                      }}
                    >
                      {t("Reset")}
                    </Button>
                  ) : null}
                  {extra ? (
                    <Button
                      onClick={() => {
                        extra.run();
                        onOpenChange(false);
                      }}
                    >
                      {extra.label}
                    </Button>
                  ) : null}
                </div>
              </div>
            </Popover>
          ) : (
            <span data-part="field-label" className={s.label}>
              {label}
            </span>
          )}
          {onReset ? (
            // Pointer shortcut. The label's popover offers the same to keyboard and touch.
            <button
              type="button"
              className={s.reset}
              tabIndex={-1}
              aria-hidden="true"
              data-tip={t("Reset {label}", { label })}
              onClick={onReset}
            >
              <Icon name="reset" />
            </button>
          ) : null}
          {hint ? (
            <span id={hintId} hidden>
              {hint}
            </span>
          ) : null}
        </div>
        <div ref={controlRef} className={s.control}>
          {children}
        </div>
      </div>
    </DescriptionContext>
  );
};

export type TextFieldProps = Omit<ComponentProps<"input">, "aria-label"> & { label: string };

export const TextField = ({ label, className, type = "text", ...props }: TextFieldProps) => {
  const description = useFieldDescription();
  return (
    <input
      data-part="text-field"
      aria-describedby={description}
      {...props}
      type={type}
      aria-label={label}
      className={cx(s.input, className)}
    />
  );
};
