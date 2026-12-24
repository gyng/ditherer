import { Icon } from "./Icon";
import s from "./sortable.module.css";

/** Shows on hover that a `useSortable` row can be dragged. Goes in its handle. */
export const SortGrip = () => (
  <span className={s.grip}>
    <Icon name="grip" />
  </span>
);
