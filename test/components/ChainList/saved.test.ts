import { afterEach, expect, it } from "vitest";
import { loadUserChains } from "components/ChainList/saved";

afterEach(() => localStorage.clear());

it("keeps older looks readable alongside damaged entries without rewriting them", () => {
  const look = { name: "Old", stateJson: JSON.stringify({ v: 2, chain: [{ n: "Ordered" }] }) };
  localStorage.setItem("_chain_broken", "null");
  localStorage.setItem("_chain_invalid", JSON.stringify({ name: "Bad", stateJson: "{" }));
  localStorage.setItem("_chain_missing", JSON.stringify({ name: "Empty" }));
  localStorage.setItem("_chain_Old", JSON.stringify(look));
  expect(loadUserChains()).toEqual([{ ...look, desc: "", filters: [] }]);
  expect(localStorage.getItem("_chain_broken")).toBe("null");
  expect(localStorage.getItem("_chain_Old")).toBe(JSON.stringify(look));
});
