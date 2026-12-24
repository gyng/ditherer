import { springEasing } from "@src/ui/spring";

const DOWN_MS = 70;
/** How far the pressed edge sinks, in pixels, so that a zoomed picture does not swing out. */
const DEPTH = 26;
const STEEPEST = 6;

type Box = { left: number; top: number; width: number; height: number };

/** The axis and degrees that push the pressed spot away. In the middle there is no tilt. */
export const tiltAt = (box: Box, at: { clientX: number; clientY: number }) => {
  const x = ((at.clientX - box.left) / box.width) * 2 - 1;
  const y = ((at.clientY - box.top) / box.height) * 2 - 1;
  const reach = Math.min(1, Math.hypot(x, y));
  const most = Math.atan(DEPTH / (Math.min(box.width, box.height) / 2)) * (180 / Math.PI);
  return { axis: [-y, x] as const, degrees: reach < 0.02 ? 0 : Math.min(STEEPEST, most) * reach };
};

/** The picture gives where it is clicked, and springs back. */
export const pressPicture = (
  picture: HTMLElement,
  box: Box,
  at: { clientX: number; clientY: number },
) => {
  const { axis, degrees } = tiltAt(box, at);
  const [x, y] = degrees ? axis : [0, 1];
  const pose = (tilt: number, scale: number) =>
    `perspective(1000px) rotate3d(${x}, ${y}, 0, ${tilt}deg) scale(${scale})`;
  const back = springEasing({ stiffness: 380, damping: 17 });
  const duration = DOWN_MS + back.duration;
  // Added to where panning and zooming have put it.
  picture.animate(
    [
      { transform: pose(0, 1), easing: "ease-out" },
      { transform: pose(degrees, 0.98), offset: DOWN_MS / duration, easing: back.easing },
      { transform: pose(0, 1) },
    ],
    { duration, composite: "add" },
  );
};
