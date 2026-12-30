import { useRef } from "react";

import type { StepTime as Step } from "reducers/filters";
import { budgetTime, timingGroupEnd } from "utils/frameTiming";

const SMOOTHING = 0.1;
/** Another step has to be this much slower to take over, so the mark does not jump. */
const LEAD = 1.25;
/** A step that takes less of the frame than this is not the one to blame. */
const SHARE = 0.35;

type Track = { names: string; steps: string[]; averages: number[]; culprit: number | null };

/** Follows running averages of the steps, and says which one holds the video up. */
export const trackSlowStep = (track: Track | null, steps: Step[]): Track => {
  const labels = steps.map((step) => step.name);
  for (let start = 0, end = 0; start < steps.length; start = end) {
    end = timingGroupEnd(steps, start);
    if (end <= start + 1 || end > steps.length) continue;
    const group = steps.slice(start, end);
    // Point to the same control Auto would adjust, while naming every
    // filter covered by the measured duration.
    const assigned = group.findIndex((step) => (step.budgetMs ?? 0) > 0);
    const measured = steps[start].groupSize ? start : end - 1;
    labels[assigned < 0 ? measured : start + assigned] = group.map((step) => step.name).join(" + ");
  }
  const names = labels.join();
  const known = track?.names === names ? track : null;
  const averages = steps.map((step, index) => {
    const ms = budgetTime(step);
    return known ? known.averages[index] + (ms - known.averages[index]) * SMOOTHING : ms;
  });
  const total = averages.reduce((sum, ms) => sum + ms, 0);
  const slowest = averages.indexOf(Math.max(...averages));
  const held = known?.culprit ?? null;
  const culprit =
    held !== null && averages[slowest] < averages[held] * LEAD ? held : Math.max(slowest, 0);
  return {
    names,
    steps: labels,
    averages,
    culprit: total > 0 && averages[culprit] >= total * SHARE ? culprit : null,
  };
};

/** The slowest first, and only those that matter. */
export const describeSlowSteps = ({ steps, averages }: Track) => {
  const total = averages.reduce((sum, ms) => sum + ms, 0);
  const slowest = steps
    .map((name, index) => ({ name, ms: averages[index] }))
    .filter(({ ms }) => ms >= total * 0.15)
    .sort((a, b) => b.ms - a.ms)
    .slice(0, 3);
  return [
    "Video is not smooth. Slowest filters, per frame:",
    ...slowest.map(({ name, ms }) => `- ${name}\t${Math.round(ms)} ms`),
  ].join("\n");
};

/** While the video is slow: the one to blame. */
export const useSlowStep = (slow: boolean, steps: Step[] | null | undefined) => {
  const trackRef = useRef<Track | null>(null);
  const seenRef = useRef<Step[] | null>(null);
  if (steps?.length && steps !== seenRef.current) {
    seenRef.current = steps;
    trackRef.current = trackSlowStep(trackRef.current, steps);
  }
  const track = trackRef.current;
  const textRef = useRef({ text: "", names: "", at: 0, averages: [] as number[] });
  if (!slow || !track || !steps?.length) return { id: null, tip: "", ms: 0, group: "" };
  const { text, names, at } = textRef.current;
  const now = performance.now();
  // Often enough to be right, and seldom enough to be read.
  if (!text || names !== track.names || now - at > 2000)
    textRef.current = {
      text: describeSlowSteps(track),
      names: track.names,
      at: now,
      averages: track.averages,
    };
  const { culprit } = track;
  return {
    id: culprit === null ? null : (steps[culprit]?.id ?? null),
    group:
      culprit !== null && track.steps[culprit] !== steps[culprit]?.name ? track.steps[culprit] : "",
    tip: textRef.current.text,
    ms: culprit === null ? 0 : Math.round(textRef.current.averages[culprit]),
  };
};
