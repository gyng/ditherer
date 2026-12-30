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
  /** Portion of ms spent transferring and resizing the picture. */
  resizeMs?: number;
  /** Whether its resolution may be changed. */
  auto: boolean;
  /** Number of steps included in this timing, starting here. */
  groupSize?: number;
};

export type Frame = {
  steps: Step[];
  calibrating?: boolean;
  webgpu?: boolean;
  /** Whether Auto actually reduced the delivered frame. It can still be
   * in flight when the next working size is chosen. */
  reduced?: boolean;
  /** When it was done. */
  now: number;
  /** Target time per frame, including copying the picture. */
  interval?: number;
  /** Time left for the filters after copying the picture. */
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
  const totals = new Map<string, { ms: number; resizeMs: number }>();
  let since = 0;
  let riseWait = RISE_WAIT_MS;
  let rose = false;
  let trialFrames = 0;
  let trialDeadline = 0;
  let wasCalibrating = false;
  /** What those that just fell cost before, and where they fell from. */
  let fell = new Map<string, { cost: number; from: number; members?: string[] }>();
  /** Size made no difference to these. */
  let futile = new Map<string, { until: number; wait: number }>();

  const levelOf = (id: string) => levels[id] ?? 1;
  const change = (next: Map<string, number>, now: number) => {
    levels = Object.fromEntries([...next].filter(([, level]) => level < 1));
    seen = 0;
    totals.clear();
    since = now;
    // The worker measures each working size separately. A previous
    // comparison cannot decide whether to shrink this one again.
    trialFrames = 0;
    return levels;
  };
  const restart = () => {
    seen = 0;
    totals.clear();
    riseWait = RISE_WAIT_MS;
    rose = false;
    trialFrames = 0;
    wasCalibrating = false;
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
    frame: ({
      steps,
      now,
      budget,
      interval = budget,
      lowest,
      calibrating,
      webgpu,
      reduced,
    }: Frame): Resolutions => {
      const current = steps.map(({ id, name, auto }) => `${id} ${name} ${auto}`).join();
      if (current !== look) {
        look = current;
        restart();
        change(new Map(steps.map(({ id, auto }) => [id, auto ? levelOf(id) : 1])), now);
      }
      // Changing resolution invalidates the measurements for this group.
      // Give it at most 20 sampled frames or half a second. A big overrun
      // still takes the normal two-frame emergency path below.
      const switched = wasCalibrating && !calibrating && webgpu;
      wasCalibrating = !!calibrating;
      if (switched) {
        // A full-size frame can already be on its way when a slow
        // reference draw prompts a reduction. Keep the detail if the
        // new renderer delivered the entire chain within budget.
        if (
          !seen &&
          fell.size &&
          reduced === false &&
          steps.reduce((sum, step) => sum + step.ms, 0) <= budget
        ) {
          fell.clear();
          return change(new Map(), now);
        }
        // Judge the new renderer on its own frames. A losing trial keeps
        // all the reference timings and can lower quality immediately.
        seen = Math.min(seen, WARM_UP_FRAMES);
        totals.clear();
      }
      if (calibrating) {
        if (trialFrames === 0) trialDeadline = now + 500;
        trialFrames++;
      }
      const waiting = !!calibrating && trialFrames <= 20 && now < trialDeadline;
      seen += 1;
      if (seen <= WARM_UP_FRAMES) return levels;
      for (const { id, ms, resizeMs = 0 } of steps) {
        const total = totals.get(id) ?? { ms: 0, resizeMs: 0 };
        total.ms += ms;
        total.resizeMs += resizeMs;
        totals.set(id, total);
      }
      let frames = seen - WARM_UP_FRAMES;
      const sum = [...totals.values()].reduce((all, total) => all + total.ms, 0) / frames;
      // Six very slow frames would take seconds, and two leave no doubt.
      // During calibration judge the overrun against two whole extra
      // frames. The budget already subtracts the cost of copying once.
      const hopeless = frames >= 2 && sum > budget + 2 * (waiting ? interval : budget);
      // Whether a change helped takes the full number.
      if (waiting && !hopeless) return levels;
      if (frames < FRAMES_TO_JUDGE && (!hopeless || fell.size > 0)) return levels;
      // Reduce the weight of older frames without changing the averages
      // used for this decision. Keep the divisor in sync with the totals.
      if (frames >= FRAMES_TO_JUDGE * 2) {
        for (const total of totals.values()) {
          total.ms *= FRAMES_TO_JUDGE / frames;
          total.resizeMs *= FRAMES_TO_JUDGE / frames;
        }
        frames = FRAMES_TO_JUDGE;
        seen = WARM_UP_FRAMES + frames;
      }
      const costOf = (id: string) => (totals.get(id)?.ms ?? 0) / frames;
      const plan = new Map(steps.map(({ id }) => [id, levelOf(id)]));

      const sumOf = (ids: string[]) => ids.reduce((total, id) => total + costOf(id), 0);
      const wasted = [...fell].filter(
        ([id, { cost, members }]) => (members ? sumOf(members) : costOf(id)) > cost * WORTHWHILE,
      );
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

      const costAt = (id: string, level: number) => {
        // Only scale the inner draw by area. The two resizes work with
        // the same outer picture, and disappear at full resolution.
        const resize = (totals.get(id)?.resizeMs ?? 0) / frames;
        const draw = (costOf(id) - resize) * (level / levelOf(id)) ** 2;
        return level === 1 ? draw : draw + resize;
      };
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
        // Reducing one step can break up an entire GPU draw. Compare
        // the same set of steps before and after, even if the renderer
        // now reports separate timings for each one.
        let members: string[] | undefined;
        for (const [i, { id, groupSize }] of steps.entries()) {
          if (groupSize && groupSize > 1)
            members = steps.slice(i, i + groupSize).map((step) => step.id);
          const from = levelOf(id);
          if (plan.get(id) !== from)
            fell.set(
              id,
              members ? { cost: sumOf(members), from, members } : { cost: costOf(id), from },
            );
          if (members && members[members.length - 1] === id) members = undefined;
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
