import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { initialState } from "reducers/filters";
import { projectResult } from "components/App/projectResult";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

function setup() {
  const input = document.createElement("canvas");
  const output = document.createElement("canvas");
  const before = {
    ...initialState,
    inputImage: document.createElement("canvas"),
    inputFrameToken: 3,
  };
  const chain = [...before.chain];
  const state: typeof initialState = {
    ...before,
    chain,
    outputChain: chain,
    outputImage: output,
    outputLayers: before.layers,
    outputFrameToken: 3,
  };
  const render = vi.fn();
  const capture = vi.fn(async () => new Blob(["done"]));
  let cancelled = false;
  const wait = () =>
    projectResult(
      before,
      () => ({ state, input, filterError: null }),
      render,
      capture,
      () => cancelled,
    );
  const open = () => {
    state.inputImage = document.createElement("canvas");
    state.inputFrameToken++;
  };
  return {
    state,
    open,
    input,
    wait,
    render,
    capture,
    stop: () => {
      cancelled = true;
    },
  };
}

it("waits for the restored input canvas, then for a full result of its own frame and layers", async () => {
  const { state, open, input, wait, render, capture } = setup();
  const done = wait();
  await vi.advanceTimersByTimeAsync(1200);
  open();
  input.width = 1;
  await vi.advanceTimersByTimeAsync(300);
  expect(render).not.toHaveBeenCalled();
  input.width = state.inputImage!.width;
  await vi.advanceTimersByTimeAsync(100);
  expect(render).toHaveBeenCalledWith(input);
  expect(capture).not.toHaveBeenCalled();
  state.outputFrameToken = state.inputFrameToken;
  state.outputLayers = [];
  await vi.advanceTimersByTimeAsync(100);
  state.outputLayers = state.layers;
  state.outputReduced = true;
  await vi.advanceTimersByTimeAsync(100);
  state.outputReduced = false;
  state.outputChain = [];
  await vi.advanceTimersByTimeAsync(100);
  expect(capture).not.toHaveBeenCalled();
  state.outputChain = state.chain;
  await vi.advanceTimersByTimeAsync(100);
  expect(await done).toBeInstanceOf(Blob);
  expect(capture).toHaveBeenCalledOnce();
});

it("asks again for a lost result without reopening a slow picture", async () => {
  const { state, open, wait, render, capture } = setup();
  open();
  render
    .mockImplementationOnce(() => {})
    .mockImplementationOnce(() => {
      state.outputFrameToken = state.inputFrameToken;
    });
  const done = wait();
  await vi.advanceTimersByTimeAsync(5000);
  expect(await done).toBeInstanceOf(Blob);
  expect(render).toHaveBeenCalledTimes(2);
  expect(capture).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

it("stops polling when another picture wins or export is stopped", async () => {
  const { wait, stop, capture } = setup();
  const done = wait();
  stop();
  await vi.advanceTimersByTimeAsync(100);
  expect(await done).toBeNull();
  expect(capture).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});

it("bounds retries if the filter never replies", async () => {
  const { open, wait, render } = setup();
  open();
  const failed = expect(wait()).rejects.toThrow(/timed out/i);
  await vi.advanceTimersByTimeAsync(60000);
  await failed;
  expect(render.mock.calls.length).toBeLessThan(15);
  expect(vi.getTimerCount()).toBe(0);
});
