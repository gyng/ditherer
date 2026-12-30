import { filterById, filterIdOf } from "utils/filterIds";
import { pictureFrame, cancelPictureFrame } from "utils/pictureFrames";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ChainEntry } from "reducers/filters";
import { snapToRange } from "utils/autoViz";
import {
  connectMidi,
  getMidiStatus,
  hasMidiInput,
  reconnectMidi,
  subscribeMidiChanges,
  subscribeMidiControls,
} from "utils/midi";

const STORAGE_KEY = "ditherer-midi-links";

/**
 * Ties a knob to a setting. The step is found by its filter and its place among
 * steps with that filter, since step ids change with undo and reloads.
 */
export type MidiLink = { control: string; filter: string; occurrence: number; option: string };

type Target = Omit<MidiLink, "control">;
type RangeOption = { type?: string; range?: number[]; step?: number };

const isSame = (a: Target, b: Target) =>
  a.filter === b.filter && a.occurrence === b.occurrence && a.option === b.option;

const isLink = (value: unknown): value is MidiLink => {
  const link = value as MidiLink | null;
  return (
    typeof link?.control === "string" &&
    filterById.has(link.filter) &&
    typeof link.option === "string" &&
    Number.isInteger(link.occurrence)
  );
};

const readLinks = (): MidiLink[] => {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
    return Array.isArray(stored) ? stored.filter(isLink) : [];
  } catch {
    return [];
  }
};

/** Splits "entryId:option" into a target that outlives the id. */
const targetOf = (chain: ChainEntry[], key: string): Target | null => {
  const separator = key.indexOf(":");
  const index = chain.findIndex((entry) => entry.id === key.slice(0, separator));
  if (index < 0) return null;
  const filter = filterIdOf(chain[index].displayName);
  return {
    filter,
    occurrence: chain.slice(0, index).filter((entry) => filterIdOf(entry.displayName) === filter)
      .length,
    option: key.slice(separator + 1),
  };
};

/** Where a knob position from 0 to 1 puts a setting, on its nearest step. */
export const midiValue = (amount: number, { range, step = 0 }: RangeOption) => {
  const [min, max] = range as [number, number];
  const value = min + amount * (max - min);
  return snapToRange(value, [min, max], step);
};

/**
 * Keeps links on their own steps when steps with the same filter are moved or
 * removed. A chain that is replaced outright leaves them where they are.
 */
export const followSteps = (links: MidiLink[], before: ChainEntry[], after: ChainEntry[]) => {
  const next = links.flatMap((link) => {
    const old = before.filter((entry) => filterIdOf(entry.displayName) === link.filter);
    const current = after.filter((entry) => filterIdOf(entry.displayName) === link.filter);
    const step = old[link.occurrence];
    if (!step) return [link];
    const occurrence = current.findIndex((entry) => entry.id === step.id);
    if (occurrence >= 0) return occurrence === link.occurrence ? [link] : [{ ...link, occurrence }];
    // Its step was removed. Without this it would take over an equal one that stayed.
    return old.some((entry) => current.some(({ id }) => id === entry.id)) ? [] : [link];
  });
  return next.length === links.length && next.every((link, index) => link === links[index])
    ? links
    : next;
};

/** Links MIDI knobs and faders to the chain's settings, and moves them. */
export const useMidiLinks = (
  chain: ChainEntry[],
  setOption: (option: string, value: number, chainIndex: number) => void,
) => {
  const [links, setLinks] = useState(readLinks);
  const [learning, setLearning] = useState<string | null>(null);
  const [, refresh] = useState(0);
  const latest = useRef({ chain, links, learning, setOption });
  latest.current = { chain, links, learning, setOption };

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(links));
    } catch {
      // Without storage the links last until the page closes.
    }
  }, [links]);

  const chainBefore = useRef(chain);
  useEffect(() => {
    const before = chainBefore.current;
    chainBefore.current = chain;
    if (before !== chain) setLinks((current) => followSteps(current, before, chain));
  }, [chain]);

  useEffect(() => subscribeMidiChanges(() => refresh((count) => count + 1)), []);

  useEffect(() => {
    if (latest.current.links.length > 0) void reconnectMidi();
    // A knob sends far more messages than there are frames. Only the last one counts.
    const moved = new Map<string, number>();
    let frame = 0;
    const apply = () => {
      frame = 0;
      const { chain: steps, links: current, setOption: set } = latest.current;
      for (const link of current) {
        const amount = moved.get(link.control);
        if (amount === undefined) continue;
        const step = steps.filter((entry) => filterIdOf(entry.displayName) === link.filter)[
          link.occurrence
        ];
        const option = step?.filter.optionTypes?.[link.option] as RangeOption | undefined;
        if (!step || option?.type !== "RANGE" || !option.range) continue;
        const value = midiValue(amount, option);
        if (step.filter.options?.[link.option] !== value) {
          set(link.option, value, steps.indexOf(step));
        }
      }
      moved.clear();
    };
    const unsubscribe = subscribeMidiControls((control, amount) => {
      const { chain: steps, learning: key } = latest.current;
      const target = key ? targetOf(steps, key) : null;
      if (target) {
        // Cleared here as well, since more messages arrive before the next render.
        latest.current.learning = null;
        setLearning(null);
        const next = [
          ...latest.current.links.filter((link) => !isSame(link, target)),
          { control, ...target },
        ];
        latest.current.links = next;
        setLinks(next);
      }
      moved.set(control, amount);
      frame ||= pictureFrame(apply);
    });
    return () => {
      unsubscribe();
      cancelPictureFrame(frame);
    };
  }, []);

  const learn = useCallback((key: string | null) => {
    setLearning(key);
    if (key) void connectMidi();
  }, []);

  return {
    status: getMidiStatus(),
    hasInput: hasMidiInput(),
    hasLinks: links.length > 0,
    learning,
    learn,
    connect: connectMidi,
    controlOf: (key: string) => {
      const target = targetOf(chain, key);
      return target ? (links.find((link) => isSame(link, target))?.control ?? null) : null;
    },
    unlink: (key: string) => {
      const target = targetOf(chain, key);
      if (target) setLinks((current) => current.filter((link) => !isSame(link, target)));
    },
  };
};

export type MidiLinks = ReturnType<typeof useMidiLinks>;
