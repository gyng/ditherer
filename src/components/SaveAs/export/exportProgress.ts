import { t } from "@src/i18n";
import { formatEta } from "../helpers";

/** Often enough to look live, and seldom enough to read. */
const INTERVAL_MS = 200;
const FEWEST_FOR_ESTIMATE = 3;

/** Says which frame is done, and how long the rest will take at the speed so far. */
export const createFrameProgress = (update: (message: string, value: number) => void) => {
  const startedAt = performance.now();
  let shownAt = -Infinity;
  return (frameCount: number, fraction: number) => {
    const now = performance.now();
    if (now - shownAt < INTERVAL_MS) return;
    shownAt = now;
    const left =
      frameCount >= FEWEST_FOR_ESTIMATE && fraction > 0 && fraction < 1
        ? t(", {formatEta} left", {
            formatEta: formatEta(((now - startedAt) * (1 - fraction)) / fraction),
          })
        : "";
    update(t("Frame {frameCount}{left}", { frameCount, left }), 0.02 + fraction * 0.88);
  };
};
