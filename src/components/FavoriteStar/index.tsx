import { cx } from "@src/ui/cx";
import { Icon } from "@src/ui/Icon";
import s from "./styles.module.css";

/**
 * A star inside an option of a list, for the pointer. An option cannot hold a real button, so
 * the same has to be offered to keyboards and screen readers elsewhere.
 */
export const FavoriteStar = ({
  isOn,
  onToggle,
  className,
}: {
  isOn: boolean;
  onToggle: () => void;
  className?: string | undefined;
}) => (
  <span
    className={cx(s.star, className)}
    data-part="favorite"
    data-on={isOn}
    aria-hidden="true"
    onClick={(event) => {
      event.stopPropagation();
      onToggle();
    }}
    onDoubleClick={(event) => event.stopPropagation()}
  >
    <Icon name="star" />
  </span>
);
