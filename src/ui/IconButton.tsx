import { Button, type ButtonProps } from "./Button";
import { cx } from "./cx";
import { Icon, type IconName } from "./Icon";
import s from "./IconButton.module.css";

export type IconButtonProps = Omit<ButtonProps, "children" | "aria-label" | "variant"> & {
  icon: IconName;
  /** Names the button, since the icon says nothing to a screen reader. */
  label: string;
  /** Shown on hover. Defaults to the label. Empty for none, where the icon says enough. */
  tip?: string | undefined;
};

export const IconButton = ({ icon, label, tip = label, className, ...props }: IconButtonProps) => (
  <Button
    {...props}
    data-tip={tip || undefined}
    aria-label={label}
    className={cx(s.button, className)}
  >
    <Icon name={icon} />
  </Button>
);
