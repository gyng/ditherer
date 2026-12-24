/** Shares of the full size that a filter can work at. Few and far apart, since each change shows. */
export const RESOLUTIONS = [1, 0.75, 0.5, 0.35, 0.25];

/** The first frames after a change also pay for shaders and buffers. */
const WARM_UP_FRAMES = 2;
const FRAMES_TO_JUDGE = 6;
/** Room that must be left before a resolution goes up again. */
const RISE_ROOM = 0.7;
const RISE_WAIT_MS = 1500;
const LONGEST_RISE_WAIT_MS = 24_000;
/** A smaller picture that is not this much cheaper was not worth it. */
const WORTHWHILE = 0.9;
/** How long such a filter is left alone, as a busy moment can look the same. Doubles each time. */
const FUTILE_WAIT_MS = 8000;
const LONGEST_FUTILE_WAIT_MS = 120_000;
/** A filter that takes less of the budget than this has nothing to give. */
const SMALL_SHARE = 0.05;

/** What each filter works at, by its id. Those at full size are left out. */
export type Resolutions = Readonly<Record<string, number>>;

export type Step = {
  id: string;
  name: string;
  ms: number;
  /** Whether its resolution may be changed. */
  auto: boolean;
};

export type Frame = {
  steps: Step[];
  /** When it was done. */
  now: number;
  /** What one frame may cost. */
  budget: number;
  /** The lowest share that leaves a picture worth looking at. */
  lowest: number;
};

/**
 * Chooses the resolution of each filter so that frames stay within their budget. The
 * most expensive ones fall first, as far as they must and at once. They rise one step at
 * a time, and wait longer each time a rise fails.
 */
export const createResolutionControl = () => {
  let levels: Resolutions = {};
  let look = "";
  let seen = 0;
  let totals = new Map<string, number>();
  let since = 0;
  let riseWait = RISE_WAIT_MS;
  let rose = false;
  /** What those that just fell cost before, and where they fell from. */
  let fell = new Map<string, { cost: number; from: number }>();
  /** Size made no difference to these. */
  let futile = new Map<string, { until: number; wait: number }>();

  const levelOf = (id: string) => levels[id] ?? 1;
  const change = (next: Map<string, number>, now: number) => {
    levels = Object.fromEntries([...next].filter(([, level]) => level < 1));
    seen = 0;
    totals = new Map();
    since = now;
    return levels;
  };
  const restart = () => {
    seen = 0;
    totals = new Map();
    riseWait = RISE_WAIT_MS;
    rose = false;
    fell = new Map();
    futile = new Map();
  };

  return {
    reset: () => {
      levels = {};
      look = "";
    },
    /** For a new size or setting, after which costs cannot be compared with those before. */
    restart,
    frame: ({ steps, now, budget, lowest }: Frame): Resolutions => {
      const current = steps.map(({ id, name, auto }) => `${id} ${name} ${auto}`).join();
      if (current !== look) {
        look = current;
        restart();
        change(new Map(steps.map(({ id, auto }) => [id, auto ? levelOf(id) : 1])), now);
      }
      seen += 1;
      if (seen <= WARM_UP_FRAMES) return levels;
      for (const { id, ms } of steps) totals.set(id, (totals.get(id) ?? 0) + ms);
      const frames = seen - WARM_UP_FRAMES;
      const sum = [...totals.values()].reduce((all, ms) => all + ms, 0) / frames;
      // Six very slow frames would take seconds, and two leave no doubt.
      const hopeless = frames >= 2 && sum > budget * 3;
      // Whether a change helped takes the full number.
      if (frames < FRAMES_TO_JUDGE && (!hopeless || fell.size > 0)) return levels;
      const costOf = (id: string) => (totals.get(id) ?? 0) / frames;
      const plan = new Map(steps.map(({ id }) => [id, levelOf(id)]));

      const wasted = [...fell].filter(([id, { cost }]) => costOf(id) > cost * WORTHWHILE);
      fell = new Map();
      if (wasted.length > 0) {
        for (const [id, { from }] of wasted) {
          const wait = Math.min(
            LONGEST_FUTILE_WAIT_MS,
            (futile.get(id)?.wait ?? FUTILE_WAIT_MS / 2) * 2,
          );
          futile.set(id, { until: now + wait, wait });
          plan.set(id, from);
        }
        return change(plan, now);
      }

      // Judged on what is recent.
      if (frames >= FRAMES_TO_JUDGE * 2) {
        for (const [id, ms] of totals) totals.set(id, (ms / frames) * FRAMES_TO_JUDGE);
        seen = WARM_UP_FRAMES + FRAMES_TO_JUDGE;
      }

      const costAt = (id: string, level: number) => costOf(id) * (level / levelOf(id)) ** 2;
      if (sum > budget) {
        let expected = sum;
        while (expected > budget) {
          const next = steps
            .filter(({ id, auto }) => auto && now >= (futile.get(id)?.until ?? 0))
            .map(({ id }) => {
              const at = plan.get(id) ?? 1;
              return {
                id,
                cost: costAt(id, at),
                lower: RESOLUTIONS.find((level) => level < at && level >= lowest),
              };
            })
            .filter(({ cost, lower }) => lower !== undefined && cost > budget * SMALL_SHARE)
            .sort((a, b) => b.cost - a.cost)[0];
          if (next?.lower === undefined) break;
          plan.set(next.id, next.lower);
          expected += costAt(next.id, next.lower) - next.cost;
        }
        for (const { id } of steps) {
          const from = levelOf(id);
          if (plan.get(id) !== from) fell.set(id, { cost: costOf(id), from });
        }
        if (fell.size === 0) return levels;
        if (rose) riseWait = Math.min(LONGEST_RISE_WAIT_MS, riseWait * 2);
        rose = false;
        return change(plan, now);
      }

      if (now - since < riseWait) return levels;
      const [cheapest] = steps
        .filter(({ id, auto }) => auto && levelOf(id) < 1)
        .map(({ id }) => {
          const higher = RESOLUTIONS[RESOLUTIONS.indexOf(levelOf(id)) - 1] ?? 1;
          return { id, higher, extra: costAt(id, higher) - costOf(id) };
        })
        .sort((a, b) => a.extra - b.extra);
      if (cheapest && sum + cheapest.extra <= budget * RISE_ROOM) {
        rose = true;
        plan.set(cheapest.id, cheapest.higher);
        return change(plan, now);
      }
      return levels;
    },
  };
};
