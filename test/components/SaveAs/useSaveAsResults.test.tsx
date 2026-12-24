import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { useSaveAsResults } from "components/SaveAs/hooks/useSaveAsResults";

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLDivElement;
let root: Root;
let latest: ReturnType<typeof useSaveAsResults>;
let createObjectURL: ReturnType<typeof vi.fn>;
let revokeObjectURL: ReturnType<typeof vi.fn>;

const Harness = () => {
  latest = useSaveAsResults();
  return null;
};

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  let serial = 0;
  createObjectURL = vi.fn(() => `blob:result-${++serial}`);
  revokeObjectURL = vi.fn();
  Object.defineProperty(URL, "createObjectURL", { configurable: true, value: createObjectURL });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: revokeObjectURL });
  act(() => root.render(<Harness />));
});

afterEach(() => {
  if (container.isConnected) {
    act(() => root.unmount());
    container.remove();
  }
});

describe("useSaveAsResults", () => {
  it("replaces and clears results without leaking their addresses", () => {
    const first = new Blob(["first"]);
    const second = new Blob(["second"]);
    act(() => latest.setRecordedResult(first));
    expect([latest.recordedBlob, latest.recordedUrl]).toEqual([first, "blob:result-1"]);
    act(() => latest.setRecordedResult(second));
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:result-1");
    act(() => latest.setRecordedResult(null));
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:result-2");
    expect([latest.recordedBlob, latest.recordedUrl]).toEqual([null, null]);

    const result = { format: "gif" as const, blob: first, note: "5 frames" };
    act(() => latest.setFrameResult(result));
    expect([latest.frameResult, latest.frameUrl]).toEqual([result, "blob:result-3"]);
    act(() => latest.setFrameResult(null));
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:result-3");
    expect([latest.frameResult, latest.frameUrl]).toEqual([null, null]);
  });

  it("releases what is left when the window closes", () => {
    const blob = new Blob(["artifact"]);
    act(() => {
      latest.setRecordedResult(blob);
      latest.setFrameResult({ format: "apng", blob, note: null });
    });
    act(() => root.unmount());
    container.remove();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:result-1");
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:result-2");
  });
});
