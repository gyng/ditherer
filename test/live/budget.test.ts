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

it("discards compilation and judges consecutive overruns per step in hidden frames", () => {
  const frame = (a: number, b = 1) => [{ ms: a }, { ms: b }];
  const cold = frame(190);
  expect(trialBudget([cold])).toBe("testing");
  expect(trialBudget([cold, frame(3)])).toBe("ready");
  expect(trialBudget([cold, frame(55), frame(80)])).toBe("testing");
  expect(trialBudget([cold, frame(55), frame(80), frame(70)])).toBe("slow");
  expect(trialBudget([cold, frame(55), frame(1, 65), frame(70)])).toBe("ready");
});
