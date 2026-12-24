import React, { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import useMediaQuery from "@src/hooks/useMediaQuery";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

const MediaHarness = ({ query }: { query: string }) => {
  const matches = useMediaQuery(query);
  return <output>{matches ? "yes" : "no"}</output>;
};

describe("useMediaQuery", () => {
  it("returns false when matchMedia is unavailable", () => {
    Object.defineProperty(window, "matchMedia", { configurable: true, value: undefined });
    act(() => root.render(<MediaHarness query="(wide)" />));
    expect(container.textContent).toBe("no");
  });

  it("subscribes, updates, and replaces listeners when the query changes", () => {
    let matches = true;
    const listeners = new Set<() => void>();
    const addEventListener = vi.fn((_name: string, listener: () => void) =>
      listeners.add(listener),
    );
    const removeEventListener = vi.fn((_name: string, listener: () => void) =>
      listeners.delete(listener),
    );
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: vi.fn(() => ({
        get matches() {
          return matches;
        },
        addEventListener,
        removeEventListener,
      })),
    });

    act(() => root.render(<MediaHarness query="(wide)" />));
    expect(container.textContent).toBe("yes");
    matches = false;
    act(() => [...listeners].forEach((listener) => listener()));
    expect(container.textContent).toBe("no");
    act(() => root.render(<MediaHarness query="(narrow)" />));
    expect(removeEventListener).toHaveBeenCalled();
    expect(addEventListener).toHaveBeenCalledTimes(2);
  });
});
