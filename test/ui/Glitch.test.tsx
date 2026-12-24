import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { Glitch } from "@src/ui";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() =>
    root.render(
      <button type="button">
        <Glitch>Line art</Glitch>
      </button>,
    ),
  );
});

const point = (type: string, pointerType: string) => {
  const event = new Event(type);
  Object.assign(event, { pointerType });
  act(() => void document.querySelector("button")!.dispatchEvent(event));
};

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.documentElement.style.removeProperty("--ui-glitch");
});

it("breaks into letters only while a mouse is over its control", () => {
  document.documentElement.style.setProperty("--ui-glitch", "320ms");
  const button = container.querySelector("button")!;
  const letters = () => button.querySelectorAll("span span").length;
  point("pointerenter", "touch");
  expect(letters()).toBe(0);
  point("pointerenter", "mouse");
  expect(letters()).toBe(8);
  expect(button.textContent).toBe("Line art");
  point("pointerleave", "mouse");
  expect(letters()).toBe(0);
});

it("stays plain in a skin without glitches", () => {
  document.documentElement.style.setProperty("--ui-glitch", "0ms");
  point("pointerenter", "mouse");
  expect(document.querySelectorAll("button span span")).toHaveLength(0);
});
