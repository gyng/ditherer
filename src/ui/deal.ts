import { hasMotion } from "./spring";

const APART = 22;
const LAST = 14;

/** Springs things in one after the other, like cards on a table. Only what is in view moves. */
export const deal = (items: Iterable<Element>) => {
  const inView = [...items].filter((item) => {
    const { top, bottom } = item.getBoundingClientRect();
    return bottom > 0 && top < window.innerHeight;
  });
  const [first] = inView;
  if (!(first instanceof HTMLElement) || !first.animate || !hasMotion(first)) return;
  inView.forEach((item, index) =>
    item.animate(
      [
        { opacity: 0, translate: "0 14px", rotate: `${index % 2 ? 2.5 : -2.5}deg`, scale: 0.94 },
        { opacity: 1, offset: 0.4 },
        { opacity: 1, translate: "0 0", rotate: "0deg", scale: 1 },
      ],
      {
        duration: 320,
        delay: Math.min(index, LAST) * APART,
        easing: "cubic-bezier(0.3, 1.5, 0.5, 1)",
        fill: "backwards",
      },
    ),
  );
};
