// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import {
  createEntryState,
  releaseIdleEntries,
} from "../../packages/ditherer-filters/src/utils/entryState";

describe("createEntryState", () => {
  it("keeps the memory of two entries apart", () => {
    const stateOf = createEntryState(() => ({ count: 0 }));
    stateOf({ _chainIndex: 0 }).count += 1;
    stateOf({ _chainIndex: 1 }).count += 5;
    expect(stateOf({ _chainIndex: 0 }).count).toBe(1);
    expect(stateOf({ _chainIndex: 1 }).count).toBe(5);
  });

  it("lets go of a place that is no longer used, and of no other", () => {
    const release = vi.fn();
    const stateOf = createEntryState(() => ({ name: "memory" }), release);
    const kept = stateOf({ _chainIndex: 0 });
    stateOf({ _chainIndex: 3 });
    for (let frame = 0; frame < 100; frame += 1) expect(stateOf({ _chainIndex: 0 })).toBe(kept);
    expect(release).toHaveBeenCalledOnce();
    expect(release).toHaveBeenCalledWith({ name: "memory" }, 3);
  });

  it("keeps all of a full chain", () => {
    const release = vi.fn();
    const stateOf = createEntryState(() => ({}), release);
    for (let frame = 0; frame < 10; frame += 1)
      for (let place = 0; place < 16; place += 1) stateOf({ _chainIndex: place });
    expect(release).not.toHaveBeenCalled();
  });

  it("lets go of a filter that is in no chain any more", () => {
    const release = vi.fn();
    const stateOf = createEntryState(() => ({}), release);
    const kept = createEntryState(() => ({}));
    const still = kept({ _chainIndex: 0 });
    stateOf({ _chainIndex: 0 });
    for (let run = 0; run < 400; run += 1) {
      expect(kept({ _chainIndex: 0 })).toBe(still);
      releaseIdleEntries();
    }
    expect(release).toHaveBeenCalledOnce();
  });
});
