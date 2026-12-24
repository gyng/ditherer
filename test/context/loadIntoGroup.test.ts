// @vitest-environment node
import { describe, expect, it } from "vitest";
import { filtersThatStay, mixBeside, withFreeIds } from "context/loadIntoGroup";
import type { SerializedFilterState } from "context/shareStateTypes";
import type { ChainEntry } from "reducers/filters";

const entry = (id: string, area?: string) => ({ id, ...(area ? { area } : {}) }) as ChainEntry;
const look = (ids: string[], more = {}) =>
  ({
    v: 2,
    chain: ids.map((i) => ({ n: "Invert", i })),
    av: { chain: { m: { c: ids.map((i) => ({ k: "beat", o: `${i}:amount`, w: 1 })), z: [] } } },
    ...more,
  }) as unknown as SerializedFilterState;
const chain = [entry("base"), entry("one", "a"), entry("two", "b")];
const state = { chain, activeIndex: 2 };

describe("loading a look into one group of filters", () => {
  it("keeps the other groups, unless the look has every group", () => {
    expect(filtersThatStay(state, look(["x"])).map(({ id }) => id)).toEqual(["base", "one"]);
    expect(filtersThatStay(state, look(["x"], { y: [] }))).toEqual([]);
  });

  it("never gives two groups a filter with the same id, and its sounds follow", () => {
    const staying = chain.slice(0, 2);
    const loaded = withFreeIds(look(["one", "new"]), staying) as unknown as {
      chain: { i: string }[];
    };
    const [renamed, kept] = loaded.chain.map(({ i }) => i);
    expect(kept).toBe("new");
    expect(staying.map(({ id }) => id)).not.toContain(renamed);
    const mix = mixBeside(loaded as never, staying, null);
    expect(mix?.connections.map(({ target }) => target)).toEqual([
      `${renamed}:amount`,
      "new:amount",
    ]);
  });

  it("keeps the sounds of the filters that stay, and drops those that go", () => {
    const connection = (id: string) => ({
      metric: "beat" as const,
      target: `${id}:amount`,
      weight: 1,
    });
    const current = { connections: [connection("base"), connection("two")] };
    const mix = mixBeside(look(["x"], { av: undefined }), chain.slice(0, 2), current);
    expect(mix?.connections.map(({ target }) => target)).toEqual(["base:amount"]);
  });
});
