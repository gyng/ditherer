import type { ComponentProps } from "react";
import { cx } from "./cx";
import s from "./Button.module.css";

export type ButtonProps = ComponentProps<"button"> & {
  variant?: "text" | "outline" | "solid" | undefined;
  /** Disabled for a moment, without losing the focus. */
  waiting?: boolean | undefined;
};

export const Button = ({
  variant = "text",
  waiting = false,
  onClick,
  className,
  type = "button",
  ...props
}: ButtonProps) => (
  <button
    data-part="button"
    data-variant={variant}
    {...props}
    type={type}
    aria-disabled={waiting || undefined}
    onClick={waiting ? (event) => event.preventDefault() : onClick}
    className={cx(s.button, s[variant], className)}
  />
);
