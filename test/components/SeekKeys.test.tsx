import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SeekKeys } from "components/Shell/SeekKeys";
import type { Keyframes } from "utils/keyframes";

const START: Keyframes = {
  size: [
    { t: 1, v: 5 },
    { t: 3, v: 9 },
  ],
  blur: [{ t: 1.2, v: 2 }],
};
let keys: Keyframes | null;
let container: HTMLDivElement;
let root: Root;

vi.mock("context/useFilter", () => ({
  useCalmFilter: () => ({
    state: { activeIndex: 0, chain: [{ id: "one", displayName: "Rain on Glass", keys }] },
    actions: {
      chainSetKeys: (_id: string, next: Keyframes | null) => {
        keys = next;
        render();
      },
    },
  }),
}));

const render = () =>
  root.render(<SeekKeys video={{ seek: vi.fn() } as never} duration={6} timeAt={() => 0} />);
const press = (key: string) =>
  act(() =>
    document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })),
  );

beforeEach(() => {
  keys = START;
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  act(render);
  container.querySelector("button")!.focus();
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

it("moves only the focused keyframe with the arrow keys, also past another", () => {
  for (let i = 0; i < 4; i += 1) press("ArrowRight");
  expect(keys).toEqual({
    size: [
      { t: 1.4, v: 5 },
      { t: 3, v: 9 },
    ],
    blur: START.blur,
  });
  expect((document.activeElement as HTMLElement).dataset.time).toBe("1.4");
});

it("leaves focus on another keyframe that is deleted or changed later", () => {
  press("ArrowRight");
  const last = [...container.querySelectorAll("button")].pop()!;
  last.focus();
  act(() => {
    keys = {
      ...keys,
      size: [
        { t: 1.1, v: 5 },
        { t: 4, v: 9 },
      ],
    };
    render();
  });
  expect((document.activeElement as HTMLElement).dataset.time).toBe("4");
});

it("keeps a keyframe of the same setting that it passes", () => {
  for (let i = 0; i < 21; i += 1) press("ArrowRight");
  expect(keys!.size).toEqual([
    { t: 3, v: 9 },
    { t: 3.1, v: 5 },
  ]);
});
