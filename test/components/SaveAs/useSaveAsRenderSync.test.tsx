import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { useSaveAsRenderSync } from "components/SaveAs/hooks/useSaveAsRenderSync";

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLDivElement;
let root: Root;
let latest: ReturnType<typeof useSaveAsRenderSync>;
let source: HTMLCanvasElement;
let refs: {
  outputCanvasRef: { current: HTMLCanvasElement | null };
  scaledCanvasRef: { current: HTMLCanvasElement | null };
};

const Harness = ({
  mult = 2,
  canvasWidth = 8,
  canvasHeight = 6,
}: {
  mult?: number;
  canvasWidth?: number;
  canvasHeight?: number;
}) => {
  latest = useSaveAsRenderSync({
    ...refs,
    mult,
    canvasWidth,
    canvasHeight,
  } as never);
  return null;
};

const render = (mult = 2, canvasWidth = 8, canvasHeight = 6) => {
  act(() =>
    root.render(<Harness mult={mult} canvasWidth={canvasWidth} canvasHeight={canvasHeight} />),
  );
};

const immediateRaf = (onFrame?: () => void) =>
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback: FrameRequestCallback) => {
    onFrame?.();
    callback(performance.now());
    return 1;
  });

const seekableVideo = (initialTime = 0) => {
  const video = document.createElement("video");
  let currentTime = initialTime;
  Object.defineProperty(video, "currentTime", {
    configurable: true,
    get: () => currentTime,
    set: (value: number) => {
      currentTime = value;
      queueMicrotask(() => video.dispatchEvent(new Event("seeked")));
    },
  });
  return video;
};

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  source = document.createElement("canvas");
  source.width = 8;
  source.height = 6;
  source.getContext("2d")!.fillRect(0, 0, 8, 6);
  refs = {
    outputCanvasRef: { current: source },
    scaledCanvasRef: { current: null },
  };
  render();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

describe("useSaveAsRenderSync", () => {
  it("creates, resizes, clears, and reuses a nearest-neighbor export canvas", () => {
    const scaled = latest.getScaledCanvas()!;
    expect(scaled.width).toBe(16);
    expect(scaled.height).toBe(12);
    expect(refs.scaledCanvasRef.current).toBe(scaled);
    expect(scaled.getContext("2d")!.imageSmoothingEnabled).toBe(false);
    expect(latest.getScaledCanvas()).toBe(scaled);

    render(3);
    expect(latest.getScaledCanvas()).toBe(scaled);
    expect(scaled.width).toBe(24);
    expect(scaled.height).toBe(18);
    refs.outputCanvasRef.current = null;
    expect(latest.getScaledCanvas()).toBeNull();
  });

  it("uses the advertised output size while the mounted canvas is still stale", () => {
    const retainedGetScaledCanvas = latest.getScaledCanvas;
    render(2, 10, 7);

    const scaled = retainedGetScaledCanvas()!;
    expect(source.width).toBe(8);
    expect(source.height).toBe(6);
    expect(scaled.width).toBe(20);
    expect(scaled.height).toBe(14);
  });

  it("settles video seeks and initializes hidden export videos", async () => {
    const video = seekableVideo(0);
    Object.assign(video, {
      requestVideoFrameCallback: (callback: () => void) => {
        callback();
        return 3;
      },
      cancelVideoFrameCallback: vi.fn(),
    });
    immediateRaf();
    await latest.waitForVideoSeekSettled(video, 4, 20);
    expect(video.currentTime).toBe(4);

    await expect(
      latest.createHiddenExportVideo({ currentSrc: "", src: "" } as never),
    ).rejects.toThrow("No source video URL");

    const originalCreate = document.createElement.bind(document);
    const clone = originalCreate("video");
    Object.defineProperty(clone, "load", {
      configurable: true,
      value: () => clone.dispatchEvent(new Event("loadedmetadata")),
    });
    vi.spyOn(document, "createElement").mockImplementation(((tag: string) =>
      tag === "video" ? clone : originalCreate(tag)) as typeof document.createElement);
    const created = await latest.createHiddenExportVideo({
      __objectUrl: "blob:source",
      currentSrc: "",
      src: "",
    } as never);
    expect(created).toBe(clone);
    expect(clone.src).toContain("blob:source");
    expect(clone.muted).toBe(true);
    expect(clone.crossOrigin).toBe("anonymous");
  });
});
