// @vitest-environment node
import { it, expect } from "vitest";
import { resumeBranch } from "../../src/context/resumeBranch";
const main = { id: "0" },
  second = { id: "1" },
  branch = { id: "2", branch: { id: "side", beside: 1 } };
it("reuses a main result and separately restores the picture before the split", () => {
  const chain = [main, second, branch];
  const result = resumeBranch(chain, 1, (id) => (id === "0" ? "base" : null));
  expect(result?.base).toBe("base");
  expect(result?.steps[2].branch?.from).toBe("source");
  expect(chain[2].branch).toEqual({ id: "side", beside: 1 });
  expect(resumeBranch(chain, 1, () => null)).toBeNull();
});
it("replays when independent sources are needed by the suffix", () => {
  expect(
    resumeBranch([main, second, branch, { id: "3", area: "ink" }], 1, () => "base"),
  ).toBeNull();
  expect(
    resumeBranch(
      [main, second, branch, { id: "3", branch: { id: "another", beside: 2 } }],
      1,
      () => "base",
    ),
  ).toBeNull();
});
