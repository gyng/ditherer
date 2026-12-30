// @vitest-environment node
import { expect, it } from "vitest";
import { delayedSource } from "filters/delay";

it("keeps a Delay entry's frames private across replacement and discarded trials", () => {
  const frame = (entry: string, now: number) => delayedSource(1, 1, 1, now, 0, entry)!;
  const picture = (red: number) =>
    ({ width: 1, height: 1, data: new Uint8ClampedArray([red, 0, 0, 255]) }) as ImageData;
  const first = picture(40);
  frame("first", 1).commit(first);
  // A trial for another entry must neither see nor evict that picture.
  expect(frame("other", 2).pixels).toBeUndefined();
  expect(frame("first", 2).pixels).toBe(first.data.buffer);
  const next = picture(190);
  frame("other", 2).commit(next);
  expect(frame("first", 3).pixels).toBeUndefined();
  expect(frame("other", 3).pixels).toBe(next.data.buffer);
});
