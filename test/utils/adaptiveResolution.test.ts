// @vitest-environment node
import { describe, expect, it } from "vitest";
import { createResolutionControl, type Resolutions } from "utils/adaptiveResolution";

type Costs = Record<string, (level: number, now: number) => number>;

/** Plays a chain for some seconds, and lists the resolutions it went through. */
const play = (
  control: ReturnType<typeof createResolutionControl>,
  costs: Costs,
  { seconds = 10, lowest = 0.25, start = 0, fixed = [] as string[] } = {},
) => {
  let levels: Resolutions = {};
  const history: Resolutions[] = [];
  for (let now = start; now < start + seconds * 1000;) {
    const steps = Object.entries(costs).map(([id, costOf]) => ({
      id,
      name: id,
      ms: costOf(levels[id] ?? 1, now),
      auto: !fixed.includes(id),
    }));
    now += Math.max(
      steps.reduce((sum, { ms }) => sum + ms, 0),
      1000 / 60,
    );
    levels = control.frame({ steps, now, budget: 1000 / 30, lowest });
    if (JSON.stringify(history.at(-1)) !== JSON.stringify(levels)) history.push(levels);
  }
  return history;
};
const byArea = (ms: number) => (level: number) => ms * level ** 2;

describe("createResolutionControl", () => {
  it("leaves a chain alone that keeps up", () => {
    expect(play(createResolutionControl(), { a: byArea(20) })).toEqual([{}]);
  });

  it("lowers only the filter that is slow, straight to what fits", () => {
    const costs = { slow: byArea(80), quick: byArea(5) };
    expect(play(createResolutionControl(), costs)).toEqual([{}, { slow: 0.5 }]);
  });

  it("shares the fall between filters that are as slow as each other", () => {
    const costs = { a: byArea(30), b: byArea(30) };
    expect(play(createResolutionControl(), costs).at(-1)).toEqual({ a: 0.5, b: 0.75 });
  });

  it("keeps its hands off a resolution that was chosen", () => {
    const costs = { chosen: byArea(80), free: byArea(30) };
    const last = play(createResolutionControl(), costs, { fixed: ["chosen"] }).at(-1);
    expect(last).toEqual({ free: 0.25 });
  });

  it("comes back up, a step at a time, once there is room", () => {
    const costs = {
      a: (level: number, now: number) => (now < 3000 ? 200 : 15) * level ** 2,
    };
    expect(play(createResolutionControl(), costs, { seconds: 15 })).toEqual([
      {},
      { a: 0.35 },
      { a: 0.5 },
      { a: 0.75 },
      {},
    ]);
  });

  it("returns a filter to full size when a smaller one is no faster, and tries the next", () => {
    const costs = { stuck: () => 60, other: byArea(40) };
    const history = play(createResolutionControl(), costs);
    expect(history.at(-1)).toEqual({ other: 0.25 });
  });

  it("gives a filter another chance when a busy moment hid that it got faster", () => {
    const costs = {
      a: (level: number, now: number) => (level < 1 && now < 2500 ? 80 : 80 * level ** 2),
    };
    const history = play(createResolutionControl(), costs, { seconds: 15 });
    expect(history.slice(0, 3)).toEqual([{}, { a: 0.5 }, {}]);
    expect(history.at(-1)).toEqual({ a: 0.5 });
  });

  it("does not hold a new size against a filter that just fell", () => {
    const control = createResolutionControl();
    play(control, { a: byArea(45) }, { seconds: 0.5 });
    control.restart();
    const history = play(control, { a: byArea(200) }, { start: 500, seconds: 5 });
    expect(history.at(-1)).toEqual({ a: 0.35 });
  });

  it("tries less and less often to rise where rising keeps failing", () => {
    // Looks like it has room at 0.5, but does not at 0.75.
    const costs = { a: (level: number) => (level > 0.5 ? 60 : 9) };
    expect(play(createResolutionControl(), costs, { seconds: 60 }).length).toBeLessThan(16);
  });

  it("does not go below the size it is given", () => {
    const history = play(createResolutionControl(), { a: byArea(400) }, { lowest: 0.5 });
    expect(history.at(-1)).toEqual({ a: 0.5 });
  });

  it("judges afresh when a filter is replaced or gone", () => {
    const control = createResolutionControl();
    play(control, { a: byArea(80), b: byArea(80) });
    const next = play(control, { b: byArea(5) }, { start: 10_000 });
    expect(next[0]).not.toHaveProperty("a");
    expect(next.at(-1)).toEqual({});
  });
});
