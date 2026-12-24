import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { ProgressBar } from "@src/ui";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const levels = (value: number) => {
  const container = document.createElement("div");
  act(() => createRoot(container).render(<ProgressBar label="Export" value={value} cells={8} />));
  const bar = container.querySelector('[role="progressbar"]')!;
  expect(bar.getAttribute("aria-valuenow")).toBe(String(value * 100));
  return [...bar.querySelectorAll("i")].map((cell) => cell.style.getPropertyValue("--at")).join("");
};

it("is empty at the start, full at the end, and fades out at its front between", () => {
  expect(levels(0)).toBe("00000000");
  expect(levels(0.5)).toBe("44432100");
  expect(levels(1)).toBe("44444444");
});
