// @vitest-environment node
import { expect, it, vi } from "vitest";
import { FrameCache } from "../../packages/ditherer-filters/src/gpu/history";

// The cache owns the allocation until a render borrows it or it is evicted.
function allocation(size: number) {
  return { size, destroy: vi.fn() } as unknown as GPUBuffer;
}

it("only reuses the exact committed input and output, once, after a seek", () => {
  const cache = new FrameCache();
  const input = new Uint32Array([1, 2, 3]);
  const output = new Uint32Array([4, 5, 6]);
  const history = {
    id: "edge",
    needsInput: true,
    input: input.slice().buffer,
    output: output.slice().buffer,
  };
  const buffer = allocation(input.byteLength + output.byteLength);
  expect(cache.save(history.id, buffer, output.buffer, input.buffer)).toBe(true);

  // The worker may reuse or transfer its arrays when the request completes.
  input[2]++;
  output[2]++;
  expect(cache.borrow({ ...history, input: input.buffer }, buffer.size)).toBeUndefined();
  expect(cache.borrow({ ...history, output: output.buffer }, buffer.size)).toBeUndefined();
  expect(cache.borrow({ ...history, id: "other" }, buffer.size)).toBeUndefined();
  expect(cache.borrow({ ...history, input: undefined }, buffer.size)).toBeUndefined();
  expect(cache.borrow({ ...history, output: new ArrayBuffer(4) }, buffer.size)).toBeUndefined();
  expect(cache.borrow(history, input.byteLength)).toBeUndefined();
  // Replacing a filter can keep its ID and allocation size, but put the
  // previous output in the first plane, where the old filter kept input.
  expect(
    cache.borrow({ ...history, needsInput: false, input: undefined }, buffer.size),
  ).toBeUndefined();
  expect(cache.borrow(history, buffer.size)).toBe(buffer);
  expect(cache.borrow(history, buffer.size)).toBeUndefined();
  expect(buffer.destroy).not.toHaveBeenCalled();
});

it("releases replaced and evicted frames without destroying borrowed or rejected buffers", () => {
  const cache = new FrameCache();
  const output = new ArrayBuffer(4);
  const history = { id: "trail", needsInput: false, input: undefined, output };
  const mib = 1024 * 1024;
  const old = allocation(16 * mib);
  const current = allocation(16 * mib);
  const borrowed = allocation(16 * mib);
  const oversized = allocation(33 * mib);
  cache.save("trail", old, output);
  cache.save("other", borrowed, output);
  cache.save("trail", current, output);
  expect(old.destroy).toHaveBeenCalledOnce();
  expect(cache.save("trail", oversized, output)).toBe(false);
  expect(cache.borrow({ ...history, id: "other" }, borrowed.size)).toBe(borrowed);
  expect(current.destroy).not.toHaveBeenCalled();
  cache.save("last", allocation(17 * mib), output);
  expect(current.destroy).toHaveBeenCalledOnce();
  expect(cache.borrow(history, current.size)).toBeUndefined();
  expect(borrowed.destroy).not.toHaveBeenCalled();
  expect(oversized.destroy).not.toHaveBeenCalled();
});
