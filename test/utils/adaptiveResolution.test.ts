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

  it.each([
    [6, 0, 0.5],
    [8, 6, 0.75],
    [10, 0, 0.5],
  ])(
    "raises quality only with room for a %i ms step including %i ms of resizing",
    (ms, resizeMs, expected) => {
      const control = createResolutionControl();
      let levels: Resolutions = {};
      for (let i = 0; i < 175; i++) {
        const full = !levels.filter;
        levels = control.frame({
          now: i * 17,
          budget: 16,
          lowest: 0.25,
          steps: [
            {
              id: "filter",
              name: "Effect",
              auto: true,
              ms: full ? 45 : levels.filter === 0.75 ? 11 : ms,
              resizeMs: full ? 0 : resizeMs,
            },
          ],
        });
        if (i === 7) expect(levels).toEqual({ filter: 0.5 });
      }
      expect(levels.filter).toBe(expected);
    },
  );

  it("does not charge the reduced renderer's resizing cost to a full-size draw", () => {
    const control = createResolutionControl();
    let levels: Resolutions = {};
    for (let i = 0; i < 100; i++) {
      const reduced = !!levels.filter;
      levels = control.frame({
        now: i * 33,
        budget: 32,
        lowest: 0.25,
        steps: [
          {
            id: "filter",
            name: "Effect",
            auto: true,
            ms: reduced ? 17 : i < 8 ? 45 : 15,
            resizeMs: reduced ? 6 : 0,
          },
        ],
      });
      if (i === 7) expect(levels).toEqual({ filter: 0.75 });
    }
    expect(levels).toEqual({});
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

describe("automatic compute playback", () => {
  const setup = () => {
    const control = createResolutionControl();
    let now = 0;
    return (cost: number, calibrating: boolean, webgpu = false, duration = cost) =>
      control.frame({
        now: (now += duration),
        steps: [{ id: "slow", name: "Slow", auto: true, ms: cost }],
        budget: 1000 / 60,
        lowest: 0.25,
        calibrating,
        webgpu,
      });
  };
  it("keeps a full-size chain eligible until a fast renderer finishes calibrating", () => {
    const tick = setup();
    for (let n = 0; n < 18; n++) expect(tick(22, n >= 2)).toEqual({});
    for (let n = 0; n < 12; n++) expect(tick(9, false, true)).toEqual({});
  });
  it.each([
    [37, 1],
    [45, 0.35],
  ])(
    "counts copying only once when a %i ms comparison risks losing full size",
    (cost, expected) => {
      const control = createResolutionControl();
      const interval = 1000 / 60;
      const frame = (i: number) =>
        control.frame({
          now: i * (cost + 8),
          interval,
          budget: interval - 8,
          lowest: 0.25,
          steps: [{ id: "slow", name: "Slow", auto: true, ms: i < 8 ? cost : 6 }],
          calibrating: i >= 2 && i < 8,
          webgpu: i >= 8,
        });
      for (let i = 0; i < 3; i++) frame(i);
      expect(frame(3).slow ?? 1).toBe(expected);
      if (expected === 1) for (let i = 4; i < 14; i++) expect(frame(i)).toEqual({});
    },
  );

  it("gives a new working size its own bounded calibration after an emergency reduction", () => {
    const tick = setup();
    for (let i = 0; i < 3; i++) tick(65, i === 2);
    expect(tick(65, true)).toEqual({ slow: 0.5 });
    for (let i = 0; i < 2; i++) tick(20, false);
    // The full-size test would have timed out already. This one has
    // only seen eight slow samples at half size.
    for (let i = 0; i < 8; i++) expect(tick(21, true, false, 55)).toEqual({ slow: 0.5 });
    for (let i = 0; i < 8; i++) expect(tick(9, false, true)).toEqual({ slow: 0.5 });
  });
  it.each([
    [10, true, false, 1],
    [10, true, true, 0.5],
    [30, true, false, 0.5],
    [10, false, false, 0.5],
  ] as const)(
    "checks an in-flight %i ms draw after reducing quality (GPU %s, reduced %s)",
    (ms, webgpu, reduced, expected) => {
      const control = createResolutionControl();
      const frame = (index: number, duration: number, gpu: boolean, small: boolean) =>
        control.frame({
          now: index * 65,
          steps: [{ id: "slow", name: "Slow", auto: true, ms: duration }],
          budget: 1000 / 60,
          lowest: 0.25,
          webgpu: gpu,
          reduced: small,
          calibrating: index === 3 || index === 4,
        });
      for (let i = 1; i <= 3; i++) frame(i, 65, false, false);
      expect(frame(4, 65, false, false)).toEqual({ slow: 0.5 });
      // The worker might already be drawing the first qualified GPU
      // frame at full size by the time the new scale reaches the editor.
      expect(frame(5, ms, webgpu, reduced).slow ?? 1).toBe(expected);
      for (let i = 6; i < 12; i++)
        expect(frame(i, 10, webgpu, expected < 1).slow ?? 1).toBe(expected);
    },
  );
  it("uses the warm reference cost immediately if calibration declines the chain", () => {
    const tick = setup();
    for (let n = 0; n < 12; n++) expect(tick(23, n >= 2)).toEqual({});
    expect(tick(23, false)).toHaveProperty("slow");
  });
  it.each([
    [24, 22, 22],
    [11, 22, 90],
    [4, 75, 75],
  ])(
    "bounds the wait at %i frames for a %i ms effect with %i ms cadence",
    (frames, cost, duration) => {
      const tick = setup();
      let reduced = false;
      for (let n = 0; n < frames; n++) reduced ||= !!tick(cost, n >= 2, false, duration).slow;
      expect(reduced).toBe(true);
    },
  );
});

describe("quality after a grouped draw splits", () => {
  it.each([
    [9, 8, 8, 1],
    [3, 8, 3, 0.75],
  ])(
    "judges all three steps when the reduced chain costs %i + %i + %i ms",
    (first, second, third, expected) => {
      const control = createResolutionControl();
      let levels: Resolutions = {};
      const changes: number[] = [];
      for (let n = 0; n < 100; n++) {
        const grouped = !levels.middle;
        const time = grouped ? [0, 20, 0] : [first, second, third];
        const steps = ["start", "middle", "end"].map((id, i) => ({
          id,
          name: id,
          auto: true,
          ms: time[i],
          ...(i === 0 && grouped && { groupSize: 3 }),
        }));
        levels = control.frame({ steps, now: n * 25, budget: 16, lowest: 0.25, webgpu: grouped });
        const level = levels.middle ?? 1;
        if (level !== changes.at(-1)) changes.push(level);
      }
      expect(changes).toContain(0.75);
      expect(changes.at(-1)).toBe(expected);
      expect(changes.length).toBeLessThanOrEqual(3);
    },
  );

  it("keeps a profitable change when an unrelated step gets busier", () => {
    const control = createResolutionControl();
    let levels: Resolutions = {};
    for (let i = 0; i < 16; i++) {
      const grouped = !levels.last;
      levels = control.frame({
        steps: [
          { id: "fixed", name: "Fixed", auto: false, ms: grouped ? 1 : 10 },
          {
            id: "first",
            name: "First",
            auto: true,
            ms: grouped ? 0 : 3,
            ...(grouped && { groupSize: 2 }),
          },
          { id: "last", name: "Last", auto: true, ms: grouped ? 20 : 9 },
        ],
        now: i * 25,
        budget: 18,
        lowest: 0.75,
        webgpu: grouped,
      });
    }
    expect(levels.last).toBe(0.75);
  });
});
