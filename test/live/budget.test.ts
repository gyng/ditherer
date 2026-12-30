// @vitest-environment node
import { it, expect } from "vitest";
import { measure, bypass, trialBudget } from "@src/live/budget";

it("ignores startup spikes, skips a sustained overrun and retries on the clock", () => {
  const spike = measure(undefined, 100, 0);
  expect(bypass(spike, 1)).toBe(false);
  const fresh = measure(spike, 9, 50);
  const twice = measure(measure(fresh, 50, 100), 50, 150);
  expect(bypass(twice, 160)).toBe(false);
  const slow = measure(twice, 50, 200);
  expect(bypass(slow, 201)).toBe(true);
  expect(bypass(slow, 2200)).toBe(false);
  const stillSlow = measure(slow, 80, 2300);
  expect(bypass(stillSlow, 4500)).toBe(true);
  expect(bypass(measure(stillSlow, 7, 6500), 6501)).toBe(false);
});
it("bypasses a hung step immediately and bounds backoff", () => {
  let state = measure(undefined, Infinity, 0);
  for (let i = 0; i < 12; i++) state = measure(state, Infinity, i * 20000);
  expect(bypass(state, 220001)).toBe(true);
  expect(bypass(state, 240000)).toBe(false);
});

it("limits quicker checks to pending, moderately slow draws and resumes normal backoff", () => {
  const twice = measure(measure(undefined, 40, 0), 40, 50);
  const active = measure(twice, 40, 100, true);
  expect(bypass(active, 200)).toBe(true);
  expect(bypass(active, 1000)).toBe(false);
  expect(bypass(measure(active, 40, 1000), 2500)).toBe(true);
  expect(bypass(measure(active, Infinity, 1000, true), 2500)).toBe(true);
  expect(bypass(measure(twice, 100, 100, true), 1600)).toBe(true);
  let load = active;
  for (let i = 0; i < 5; i++) load = measure(load, 40, load.retry, true);
  expect(load.delay).toBeGreaterThanOrEqual(4000);
  expect(bypass(measure(load, 8, load.retry), load.retry + 1)).toBe(false);
});

it("discards compilation and judges consecutive overruns per step in hidden frames", () => {
  const frame = (a: number, b = 1) => [{ ms: a }, { ms: b }];
  const cold = frame(190);
  expect(trialBudget([cold])).toBe("testing");
  expect(trialBudget([cold, frame(3)])).toBe("ready");
  expect(trialBudget([cold, frame(55), frame(80)])).toBe("testing");
  expect(trialBudget([cold, frame(55), frame(80), frame(70)])).toBe("slow");
  expect(trialBudget([cold, frame(55), frame(1, 65), frame(70)])).toBe("ready");
});

it("allows a bounded pending renderer check on hidden trials without clearing a sustained overrun", () => {
  const cold = [{ ms: 200 }],
    first = [{ ms: 40 }],
    pending = [{ ms: 40, calibrating: true }];
  const checking = [cold, first, pending, pending];
  expect(trialBudget(checking)).toBe("testing");
  expect(trialBudget([...checking, [{ ms: 12 }]])).toBe("ready");
  expect(trialBudget([...checking, first])).toBe("slow");
  expect(trialBudget([...checking, ...Array(8).fill(pending)])).toBe("slow");
  expect(trialBudget([cold, first, first, [{ ms: 100, calibrating: true }]])).toBe("slow");
  expect(trialBudget([cold, [{ ms: Infinity, calibrating: true }]])).toBe("slow");
});
it("follows the measured cost when a slow step moves from a reference draw into a GPU group", () => {
  const warm = [{ ms: 1 }, { ms: 42 }];
  const gpu = [
    { ms: 40, budgetMs: 0 },
    { ms: 0, budgetMs: 40 },
  ];
  expect(trialBudget([warm, warm, warm, gpu])).toBe("slow");
});

it("does not wait for a pending cost that disappeared from the private frame", () => {
  const steady = { ms: 2 };
  const pending = [steady, { ms: 40, calibrating: true }];
  const samples = [pending, pending, pending, pending];
  expect(trialBudget(samples)).toBe("testing");
  expect(trialBudget([...samples, [steady]])).toBe("ready");
});
