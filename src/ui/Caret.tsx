import s from "./Caret.module.css";

/** Marks a value that opens a list. */
export const Caret = () => (
  <svg className={s.caret} viewBox="0 0 8 5" aria-hidden="true">
    <path d="M.5.5 4 4 7.5.5" />
  </svg>
);
