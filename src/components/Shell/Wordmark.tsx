import type { CSSProperties } from "react";
import s from "./Wordmark.module.css";

const NAME = "Ditherer";

/** The app name. Its letters glitch in on load, and keep at it under the mouse, as does the tab's icon. */
export const Wordmark = () => (
  <h1
    className={s.wordmark}
    data-part="wordmark"
    aria-label={NAME}
    onPointerEnter={(event) => {
      if (event.pointerType === "mouse") window.glitchIcon?.(Infinity);
    }}
    onPointerLeave={() => window.glitchIcon?.(0)}
  >
    {[...NAME].map((letter, index) => (
      <span key={index} aria-hidden="true" style={{ "--i": index } as CSSProperties}>
        {letter}
      </span>
    ))}
  </h1>
);
