import type { ComponentPropsWithRef } from "react";
import { cx } from "./cx";
import { Glitch } from "./Glitch";
import glitch from "./glitch.module.css";
import s from "./Heading.module.css";

export type HeadingProps = ComponentPropsWithRef<"h2">;

/** A title in the heading font. It glitches in, and again under the pointer. */
export const Heading = ({ children, className, ...props }: HeadingProps) => (
  <h2 {...props} className={cx(s.heading, className)}>
    <span className={glitch.heading}>
      {typeof children === "string" ? <Glitch>{children}</Glitch> : children}
    </span>
  </h2>
);
