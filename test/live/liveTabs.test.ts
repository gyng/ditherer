// @vitest-environment node
import { expect, it } from "vitest";
import { liveTab, tabForCommand } from "../../src/components/Shell/liveTabs";

it("opens Play on a new device or with a stale tab preference", () => {
  expect(liveTab(null)).toBe("Play");
  expect(liveTab("Gear")).toBe("Play");
  expect(liveTab("Media")).toBe("Media");
});

it("routes commands without changing tabs for safety actions", () => {
  expect(tabForCommand("pad-8")).toBe("Play");
  expect(tabForCommand("section-next")).toBe("Play");
  expect(tabForCommand("mix")).toBe("Play");
  expect(tabForCommand("tap")).toBe("Sound");
  expect(tabForCommand("load-set")).toBe("Media");
  expect(tabForCommand("surface")).toBe("Setup");
  expect(tabForCommand("blackout")).toBeUndefined();
});
