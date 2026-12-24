import type { CSSProperties } from "react";
import "./progressBar.css";

const LEVELS = 4;

/**
 * How full a cell of the bar is, from 0 to 4. The front is a gradient: each cell of it is one
 * level less than the one before. The loading screen in index.html does the same.
 */
const levelAt = (value: number, cell: number, cells: number) =>
  Math.min(LEVELS, Math.max(0, Math.round(value * (cells + LEVELS) - cell)));

type ProgressBarProps = {
  label: string;
  /** From 0 to 1. */
  value: number;
  cells?: number;
};

/** Progress as a row of characters that fill up, with a pulse to show that work goes on. */
export const ProgressBar = ({ label, value, cells = 24 }: ProgressBarProps) => (
  <div
    className="progress-bar"
    role="progressbar"
    aria-label={label}
    aria-valuemin={0}
    aria-valuemax={100}
    aria-valuenow={Math.round(value * 100)}
  >
    {Array.from({ length: cells }, (_, cell) => {
      const level = levelAt(value, cell, cells);
      return (
        <i
          key={cell}
          aria-hidden="true"
          data-full={level === LEVELS || undefined}
          style={{ "--i": cell, "--at": level } as CSSProperties}
        />
      );
    })}
  </div>
);
