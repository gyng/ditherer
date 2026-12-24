// @vitest-environment node
import { describe, expect, it } from "vitest";
import { createSpring, rubberBand, springEasing } from "@src/ui/spring";

const run = (spring: ReturnType<typeof createSpring>, seconds: number, step: number) => {
  let furthest = spring.value;
  let moving = true;
  for (let time = 0; time < seconds && moving; time += step) {
    moving = spring.step(step);
    furthest = Math.max(furthest, spring.value);
  }
  return { furthest, moving };
};

describe("createSpring", () => {
  it("overshoots its target and then comes to rest on it, at any frame rate", () => {
    for (const step of [1 / 240, 1 / 60, 1 / 20]) {
      const spring = createSpring(0);
      spring.target = 1;
      const { furthest, moving } = run(spring, 3, step);
      expect(furthest).toBeGreaterThan(1.05);
      expect(furthest).toBeLessThan(2);
      expect(spring.value).toBeCloseTo(1, 2);
      expect(moving).toBe(false);
    }
  });

  it("is not flung away by a tab that was in the background", () => {
    const spring = createSpring(0);
    spring.target = 1;
    spring.step(60);
    expect(Math.abs(spring.value)).toBeLessThan(2);
  });
});

it("gives way less and less past a limit", () => {
  expect(rubberBand(0, 10)).toBe(0);
  expect(rubberBand(5, 10)).toBeGreaterThan(0);
  expect(rubberBand(10_000, 10)).toBeLessThanOrEqual(10);
  expect(rubberBand(-20, 10)).toBe(-rubberBand(20, 10));
  expect(rubberBand(20, 10) - rubberBand(10, 10)).toBeLessThan(rubberBand(10, 10));
});

it("turns a spring into an easing that starts at 0, passes 1 and ends on it", () => {
  const { easing, duration } = springEasing({ stiffness: 420, damping: 18 });
  const points = easing.slice("linear(".length, -1).split(",").map(Number);
  expect(points[0]).toBe(0);
  expect(points.at(-1)).toBe(1);
  expect(Math.max(...points)).toBeGreaterThan(1.05);
  expect(duration).toBeLessThan(1500);
});
