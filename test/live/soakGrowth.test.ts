// @vitest-environment node
import { expect, it } from "vitest";
import { checkGrowth } from "../e2e/liveSoak";

const samples = (counts: number[]) =>
  counts.map((jsEventListeners) => ({
    jsEventListeners,
    heap: 17_000_000,
    buffers: 8_000_000,
    textures: 10,
    timers: 4,
    workers: 2,
    videoSources: 1,
  }));

it("accepts the observed listener swings, including a high final sample", () => {
  const observed = [1824, 1849, 1824, 1799, 1824];
  const history = samples([...observed, ...observed, 1874]);
  for (let i = 2; i <= history.length; i++)
    expect(() => checkGrowth(history.slice(0, i))).not.toThrow();
});

it("detects two leaked listeners per set even below the old single-sample limit", () => {
  expect(() => checkGrowth(samples([1824, 1826, 1828, 1830, 1832]))).toThrow(/listeners/i);
});

it("also detects a rising low point when regular swings hide a leak", () => {
  const counts = Array.from({ length: 40 }, (_, i) => 1824 + 2 * i + [0, 25, 0, -25, 0][i % 5]);
  expect(() => checkGrowth(samples(counts))).toThrow(/listeners/i);
});

it("still checks other resources immediately", () => {
  const history = samples([1824, 1849]);
  history[1].textures += 5;
  expect(() => checkGrowth(history)).toThrow(/textures/i);
});
