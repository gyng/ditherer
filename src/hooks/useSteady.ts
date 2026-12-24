import { isValidElement, useEffect, useRef, useState } from "react";

type Call = (...args: unknown[]) => unknown;

/**
 * The same object for as long as its values are, so that `memo` can skip what takes it. Its
 * functions may be new on each render: they stay the same here, and call the newest.
 */
export const useSteady = <T extends object>(value: T): T => {
  const latestRef = useRef(value);
  latestRef.current = value;
  const callsRef = useRef(new Map<string, Call>());
  const steadyRef = useRef<{ from: T; to: T } | null>(null);

  const entries = Object.entries(value);
  const last = steadyRef.current;
  if (last && entries.length === Object.keys(last.from).length) {
    const before = last.from as Record<string, unknown>;
    const same = entries.every(([key, now]) =>
      typeof now === "function"
        ? typeof before[key] === "function"
        : key in before && Object.is(before[key], now),
    );
    if (same) return last.to;
  }

  const callOf = (key: string) => {
    let call = callsRef.current.get(key);
    if (!call) {
      call = (...args) => (latestRef.current as Record<string, Call>)[key](...args);
      callsRef.current.set(key, call);
    }
    return call;
  };
  const to = Object.fromEntries(
    entries.map(([key, now]) => [key, typeof now === "function" ? callOf(key) : now]),
  ) as T;
  steadyRef.current = { from: value, to };
  return to;
};

const isPlain = (value: unknown): value is Record<string, unknown> | unknown[] =>
  Array.isArray(value) ||
  (typeof value === "object" &&
    value !== null &&
    Object.getPrototypeOf(value) === Object.prototype &&
    !isValidElement(value));

type Made = {
  from: unknown;
  to: unknown;
  kids?: Made[];
  keys?: string[];
  /** For a function: what its steady stand-in calls. */
  latest?: { call: Call };
};

const idOf = (part: unknown) => (isPlain(part) && "id" in part ? part.id : undefined);

const make = (now: unknown, last: Made | undefined): Made => {
  if (last && Object.is(last.from, now)) return last;
  if (typeof now === "function") {
    if (last?.latest) {
      last.latest.call = now as Call;
      last.from = now;
      return last;
    }
    const latest = { call: now as Call };
    return { from: now, to: (...args: unknown[]) => latest.call(...args), latest };
  }
  if (!isPlain(now)) return { from: now, to: now };

  if (Array.isArray(now)) {
    const before = Array.isArray(last?.from) ? last.kids : undefined;
    const kids = now.map((part, index) => {
      let old = before?.[index];
      if (old && Object.is(old.from, part)) return old;
      // By their id, so that one more in a list does not make all that follow new.
      const id = idOf(part);
      if (id !== undefined && idOf(old?.from) !== id)
        old = before?.find((kid) => idOf(kid.from) === id);
      return make(part, old);
    });
    const same =
      before?.length === kids.length &&
      kids.every((kid, index) => Object.is(kid.to, before[index].to));
    return { from: now, to: same ? last!.to : kids.map((kid) => kid.to), kids };
  }

  const keys = Object.keys(now);
  const before = last?.keys ? last : undefined;
  const kids = keys.map((key) => make(now[key], before?.kids![before.keys!.indexOf(key)]));
  const same =
    before?.keys!.length === keys.length &&
    keys.every((key, index) => before.keys![index] === key) &&
    kids.every((kid, index) => Object.is(kid.to, before.kids![index].to));
  return {
    from: now,
    to: same ? before!.to : Object.fromEntries(keys.map((key, index) => [key, kids[index].to])),
    kids,
    keys,
  };
};

/**
 * `useSteady` for a list of objects that hold objects, such as the Menu's commands. Whatever
 * part of it reads the same stays the same object, and its functions call the newest.
 */
export const useSteadyTree = <T extends object>(value: T): T => {
  const madeRef = useRef<Made | undefined>(undefined);
  madeRef.current = make(value, madeRef.current);
  return madeRef.current.to as T;
};

/** Follows a value that changes with every frame, but only this often. */
export const useSlowed = <T>(value: T, ms: number): T => {
  const [shown, setShown] = useState(value);
  const shownAtRef = useRef(0);
  useEffect(() => {
    const show = () => {
      shownAtRef.current = performance.now();
      setShown(() => value);
    };
    const wait = shownAtRef.current + ms - performance.now();
    if (wait <= 0) {
      show();
      return;
    }
    const timer = setTimeout(show, wait);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return shown;
};
