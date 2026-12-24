import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import AudioVizControls from "components/AudioVizControls";
import { setGlobalAudioVizModulation } from "utils/audioVizBridge";

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeEach(() => {
  // Minimal navigator.mediaDevices stub so the component's device-enumeration
  // effects can resolve without actually touching the host audio stack.
  const mediaDevices = {
    enumerateDevices: vi.fn().mockResolvedValue([]),
    getUserMedia: vi.fn().mockRejectedValue(new Error("not available in test")),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  };
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: mediaDevices,
  });
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  container?.remove();
  container = null;
  root = null;
  setGlobalAudioVizModulation("chain", null);
  setGlobalAudioVizModulation("screensaver", null);
});

const mount = (element: React.ReactElement) => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root!.render(element);
  });
};

describe("AudioVizControls", () => {
  it("offers a listen switch, a source and normalization, off by default", () => {
    mount(<AudioVizControls channel="chain" />);
    const listen = container!.querySelector('[role="switch"][aria-label="Listen"]')!;
    expect(listen.getAttribute("aria-checked")).toBe("false");
    expect(container!.querySelector('[role="combobox"][aria-label="Source"]')?.textContent).toBe(
      "Microphone",
    );
    act(() =>
      [...container!.querySelectorAll("button")]
        .find((button) => button.getAttribute("aria-label") === "Options")!
        .click(),
    );
    const normalize = container!.querySelector<HTMLButtonElement>(
      '[role="switch"][aria-label="Normalize sounds"]',
    )!;
    expect(normalize.disabled).toBe(true);
  });
});
