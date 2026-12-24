export type SpringOptions = {
  /** How hard it pulls to its target. */
  stiffness?: number;
  /** How fast a swing dies out. Below twice the root of the stiffness, it overshoots. */
  damping?: number;
};

const STEP = 1 / 240;

/** A weight on a spring. Call `step` with the seconds passed; it is `true` until at rest. */
export const createSpring = (
  value: number,
  { stiffness = 420, damping = 18 }: SpringOptions = {},
) => {
  const spring = {
    value,
    target: value,
    velocity: 0,
    step: (seconds: number) => {
      // Small steps keep it stable, and a long pause must not fling it.
      for (let left = Math.min(seconds, 0.064); left > 0; left -= STEP) {
        const dt = Math.min(left, STEP);
        const pull = (spring.target - spring.value) * stiffness - spring.velocity * damping;
        spring.velocity += pull * dt;
        spring.value += spring.velocity * dt;
      }
      return Math.abs(spring.velocity) > 0.01 || Math.abs(spring.target - spring.value) > 0.001;
    },
  };
  return spring;
};

/** A spring as an easing and the milliseconds it takes, for the Web Animations API. */
export const springEasing = (options: SpringOptions) => {
  const spring = createSpring(0, options);
  spring.target = 1;
  const points = ["0"];
  while (spring.step(1 / 60) && points.length < 90) points.push(spring.value.toFixed(3));
  return { easing: `linear(${points.join()}, 1)`, duration: (points.length * 1000) / 60 };
};

/** Calls `frame` with the seconds passed until it returns false. Returns a way to stop. */
export const animate = (frame: (seconds: number) => boolean) => {
  let last = performance.now();
  let id = requestAnimationFrame(function next(now) {
    const seconds = Math.max(0, now - last) / 1000;
    last = now;
    if (frame(seconds)) id = requestAnimationFrame(next);
  });
  return () => cancelAnimationFrame(id);
};

/** The skin's shortest motion in milliseconds. Browsers write it as ".14s" too. */
export const quickMs = (element: Element) => {
  const text = getComputedStyle(element).getPropertyValue("--ui-quick").trim();
  return (Number.parseFloat(text) || 0) * (text.endsWith("ms") ? 1 : 1000);
};

/** Whether the person asked for less motion. */
export const wantsStill = () =>
  Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);

/** Whether this element may move: not with reduced motion, nor in a skin without any. */
export const hasMotion = (element: Element) => !wantsStill() && quickMs(element) > 0;

/** Pulling past a limit gets harder, and never passes `most`. */
export const rubberBand = (past: number, most: number) =>
  Math.sign(past) * most * (1 - 1 / (Math.abs(past) / most / 2 + 1));
