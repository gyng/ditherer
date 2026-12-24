/** How long a new picture takes to come in. */
export const ENTRANCE_MS = 420;
/** Starts anyway after this long, as some browsers load nothing until a video plays. */
const LONGEST_HOLD_MS = 3000;
const CHECK_MS = 40;

/**
 * Calls `start` once a paused video can play through, its first frame is on screen, and
 * nothing is still moving in front of it. Returns a call that gives up.
 */
export const holdPlayback = ({
  video,
  isShown,
  start,
}: {
  video: HTMLVideoElement;
  isShown: () => boolean;
  start: () => void;
}) => {
  const givesUpAt = performance.now() + LONGEST_HOLD_MS;
  const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  let shownAt: number | null = null;
  const check = () => {
    const now = performance.now();
    if (shownAt === null && isShown()) shownAt = now;
    const settled =
      shownAt !== null &&
      now - shownAt >= (still ? 0 : ENTRANCE_MS) &&
      !document.getElementById("boot");
    if ((settled && video.readyState >= HTMLMediaElement.HAVE_ENOUGH_DATA) || now >= givesUpAt)
      start();
    else timer = setTimeout(check, CHECK_MS);
  };
  let timer = setTimeout(check, CHECK_MS);
  return () => clearTimeout(timer);
};
