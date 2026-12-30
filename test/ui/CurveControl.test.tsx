import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CurveControl } from "@src/ui/controls/CurveControl";
import { installDomStubs } from "./domStubs";

beforeAll(installDomStubs);

let container: HTMLDivElement;
let root: Root;
let onChange: ReturnType<typeof vi.fn<(value: string) => void>>;

const render = (value: unknown) =>
  act(() => root.render(<CurveControl label="Tone" value={value} onChange={onChange} />));
const path = () => container.querySelector("path:last-of-type")!.getAttribute("d");
const points = () => container.querySelectorAll("svg g");
const pointsField = () => container.querySelector<HTMLInputElement>('[aria-label="Tone points"]')!;

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  onChange = vi.fn();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("CurveControl", () => {
  it("normalizes fractional and unsorted points, and falls back to a straight line", () => {
    render("[[1,1],[0.5,0.25],[0,0],[42]]");
    expect(points()).toHaveLength(3);
    expect(path()).toBe("M 0 255 L 128 191 L 255 0");

    render("not json");
    expect(path()).toBe("M 0 255 L 255 0");
    render({ unexpected: true });
    expect(pointsField().value).toBe("[[0,0],[255,255]]");
  });

  it("can lift black by just one byte without snapping it to white", () => {
    render("[[0,1],[255,255]]");
    expect(path()).toBe("M 0 254 L 255 0");
    act(() => container.querySelector("button")!.click());
    expect(onChange).toHaveBeenLastCalledWith("[[0,254],[255,0]]");
  });

  it("adds, drags within its neighbours, and removes points, but keeps the ends", () => {
    render("[[0,0],[255,255]]");
    const svg = container.querySelector("svg")!;
    svg.getBoundingClientRect = () => new DOMRect(0, 0, 255, 255);
    const pointer = (target: EventTarget, type: string, clientX = 0, clientY = 0) =>
      act(() => {
        target.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX, clientY }));
      });

    pointer(svg, "pointerdown", 64, 64);
    expect(onChange).toHaveBeenLastCalledWith("[[0,0],[64,191],[255,255]]");
    pointer(window, "pointermove", 300, -20);
    expect(onChange).toHaveBeenLastCalledWith("[[0,0],[254,255],[255,255]]");
    pointer(window, "pointerup");
    pointer(window, "pointermove", 10, 10);
    expect(onChange).toHaveBeenCalledTimes(2);

    pointer(points()[1], "dblclick");
    expect(onChange).toHaveBeenLastCalledWith("[[0,0],[255,255]]");
    pointer(points()[0], "dblclick");
    expect(points()).toHaveLength(2);
  });

  it("inverts, and accepts points as text", () => {
    render("[[0,20],[100,80],[255,220]]");
    act(() => container.querySelector("button")!.click());
    expect(onChange).toHaveBeenLastCalledWith("[[0,235],[100,175],[255,35]]");

    act(() => {
      const field = pointsField();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
        field,
        "[[0,10],[255,245]]",
      );
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(onChange).toHaveBeenLastCalledWith("[[0,10],[255,245]]");
    expect(path()).toBe("M 0 245 L 255 10");
  });
});
