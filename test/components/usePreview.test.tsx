import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { PreviewStep } from "components/LooksBrowser/items";
import { usePreview } from "components/LooksBrowser/usePreview";

let container: HTMLDivElement;
let root: Root;
let frames: Map<number, FrameRequestCallback>;
let source: HTMLCanvasElement;

const Preview = ({ steps }: { steps: PreviewStep[] }) => (
  <canvas ref={usePreview({ steps, source, video: null, maxSize: 20 })} />
);

const step = (func: unknown, extra = {}) =>
  ({ entry: { displayName: "Test", filter: { func, ...extra } }, options: {} }) as never;

const nextFrame = (time: number) => {
  const pending = [...frames.values()];
  frames.clear();
  pending.forEach((callback) => callback(time));
};

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  frames = new Map();
  let id = 0;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frames.set(++id, callback);
    return id;
  });
  vi.stubGlobal("cancelAnimationFrame", (request: number) => frames.delete(request));
  source = document.createElement("canvas");
  source.width = 40;
  source.height = 20;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("feeds past frames to temporal filters and stops when unmounted", () => {
  const func = vi.fn((input: HTMLCanvasElement) => input);
  const steps = [step(func, { temporal: true })];
  act(() => root.render(<Preview steps={steps} />));

  nextFrame(0);
  // The next one waits for longer after a slow one, as on a busy machine.
  nextFrame(60_000);
  expect(func).toHaveBeenCalledTimes(2);
  const calls = func.mock.calls as unknown as [HTMLCanvasElement, Record<string, unknown>][];
  expect(calls[0][1]).toMatchObject({ _frameIndex: 0, _prevInput: null, _ema: null });
  expect(calls[1][1]).toMatchObject({
    _frameIndex: 1,
    _prevInput: expect.any(Uint8ClampedArray),
    _prevOutput: expect.any(Uint8ClampedArray),
  });

  act(() => root.render(null));
  expect(frames.size).toBe(0);
});

it("shows the source when a filter fails", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const steps = [
    step(() => {
      throw new Error("broken");
    }),
  ];
  act(() => root.render(<Preview steps={steps} />));
  expect(warn).toHaveBeenCalled();
  const canvas = container.querySelector("canvas")!;
  expect([canvas.width, canvas.height]).toEqual([20, 10]);
});

it("applies the sound to the options of every frame, and draws one frame when still", () => {
  const func = vi.fn((input: HTMLCanvasElement) => input);
  const steps = [step(func)];
  let level = 0;
  const modulate = () => ({ amount: ++level });
  const Modulated = ({ still }: { still: boolean }) => (
    <canvas ref={usePreview({ steps, source, video: null, maxSize: 20, modulate, still })} />
  );
  act(() => root.render(<Modulated still={false} />));
  nextFrame(0);
  nextFrame(1000);
  const amounts = (func.mock.calls as unknown as [unknown, { amount: number }][]).map(
    ([, options]) => options.amount,
  );
  expect(amounts).toEqual([1, 2]);

  act(() => root.render(<Modulated still />));
  nextFrame(2000);
  expect(func).toHaveBeenCalledTimes(3);
});

it("stops a failed animated preview until its settings change", () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const broken = vi.fn(() => {
    throw new Error("failed");
  });
  act(() => root.render(<Preview steps={[step(broken, { temporal: true })]} />));
  nextFrame(0);
  nextFrame(60000);
  expect(broken).toHaveBeenCalledOnce();
  expect(frames.size).toBe(0);
  const fixed = vi.fn((input) => input);
  act(() => root.render(<Preview steps={[step(fixed, { temporal: true })]} />));
  nextFrame(61000);
  expect(fixed).toHaveBeenCalledOnce();
});

it("starts a branch from the original even when a preceding filter changed the picture", () => {
  const changed = document.createElement("canvas");
  const branch = vi.fn((input: HTMLCanvasElement) => input);
  const steps: PreviewStep[] = [step(() => changed), step(branch)];
  steps[1].branch = { id: "paint", from: "source", mix: { strength: 0.5, linearLight: true } };
  act(() => root.render(<Preview steps={steps} />));
  expect(branch).toHaveBeenCalledOnce();
  expect(branch.mock.calls[0][0]).not.toBe(changed);
});
