import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { useSteadyTree } from "@src/hooks/useSteady";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

type Item = { id: string; label: string; run: () => void; range?: { value: number } };

const renderer = () => {
  const root = createRoot(document.createElement("div"));
  let seen: Item[] = [];
  const Probe = ({ items }: { items: Item[] }) => {
    seen = useSteadyTree(items);
    return null;
  };
  return (items: Item[]) => {
    act(() => root.render(<Probe items={items} />));
    return seen;
  };
};

it("keeps what reads the same, and its functions call the newest", () => {
  const render = renderer();
  const item = (id: string, run: () => void, value = 1): Item => ({
    id,
    label: id,
    run,
    range: { value },
  });
  const old = vi.fn();
  const newest = vi.fn();
  const first = render([item("a", old), item("b", old)]);
  const second = render([item("a", newest), item("b", newest)]);
  expect(second).toBe(first);
  second[0].run();
  expect(newest).toHaveBeenCalledOnce();
  expect(old).not.toHaveBeenCalled();

  // Only what changed is new, wherever it stands in the list.
  const third = render([item("new", old), item("a", newest), item("b", newest, 2)]);
  expect(third.map(({ id }) => id)).toEqual(["new", "a", "b"]);
  expect(third[1]).toBe(first[0]);
  expect(third[2]).not.toBe(first[1]);
  expect(third[2].range).toEqual({ value: 2 });
});
