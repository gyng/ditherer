import { it, expect, vi, afterEach } from "vitest";
import * as storage from "@src/live/sets";
import { LiveSession } from "@src/live/session";
import { MAX_BYTES, MediaBin, type Addition } from "@src/live/media";
import { createTools, type WebMCPBindings } from "@src/webmcp/tools";

const original = { action: "look", preset: "amber-terminal" };
const own = [original, null, null, null, null, null, null, null];
const live = new LiveSession(() => ({ canvas: null, source: null, steps: null }));
const binCall = (args: object) =>
  createTools({ live } as WebMCPBindings)
    .find((t) => t.name === "ditherer.liveBin")!
    .execute(args);
afterEach(() => {
  live.end();
  live.allow();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});
it("isolates agent pads and files even across human edits, supports restore and explicit adoption", async () => {
  localStorage.setItem(storage.padKey, JSON.stringify(own));
  let files: Addition[] = [];
  vi.spyOn(storage, "deviceFiles").mockImplementation(async (next) => (files = next ?? files));
  vi.stubGlobal(
    "fetch",
    async () =>
      new Response(new Blob(["agent"], { type: "video/mp4" }), {
        headers: { "Content-Type": "video/mp4" },
      }),
  );
  await binCall({ action: "clear", pad: 1 });
  await binCall({ action: "assign", pad: 2, content: original });
  await binCall({ action: "add", url: "https://example.org/clip.mp4", name: "agent" });
  expect(live.bin.additions).toHaveLength(1);
  live.assign(3, original);
  await live.add(new Blob(["mine"], { type: "video/mp4" }), "mine");
  expect(files.map((i) => i.name)).toEqual(["mine"]);
  expect(JSON.parse(localStorage.getItem(storage.padKey)!)).toEqual([
    original,
    null,
    original,
    ...own.slice(3),
  ]);
  live.safety("takeover");
  live.restorePads();
  expect(live.pads.slice(0, 3)).toEqual([original, null, original]);
  live.end();
  live.allow();
  await binCall({ action: "clear", pad: 1 });
  await binCall({ action: "add", url: "https://example.org/clip.mp4", name: "kept" });
  await live.keepSet();
  expect(JSON.parse(localStorage.getItem(storage.padKey)!)[0]).toBeNull();
  expect(files.map((i) => i.name)).toEqual(["mine", "kept"]);
});
it("a failed read prevents destructive writes for the session", async () => {
  localStorage.setItem(storage.padKey, "damaged");
  const db = vi.spyOn(storage, "deviceFiles").mockRejectedValue(new Error("denied"));
  live.enable();
  await live.loading;
  live.assign(3, original);
  await live.saveBin();
  expect(localStorage.getItem(storage.padKey)).toBe("damaged");
  expect(db).toHaveBeenCalledTimes(1);
});
it("keeps large local clips by reference, enforcing the agent budget separately", async () => {
  const bin = new MediaBin();
  const large = new Blob(["x"], { type: "video/mp4" });
  Object.defineProperty(large, "size", { value: MAX_BYTES + 1 });
  await bin.add(large, "large.mp4");
  await expect(bin.add(large, "agent", "agent")).rejects.toThrow(/64 MiB/);
  expect(storage.references(bin.additions)).toEqual(["large.mp4"]);
  const set = await storage.pack(own as never, bin.additions);
  expect(set.size).toBeLessThan(1024);
  const restored = await storage.unpack(set, bin.additions);
  expect(restored.files[0].blob).toBe(large);
  await expect(storage.unpack(set)).rejects.toThrow(/large.mp4/);
  bin.dispose();
});

it("refuses a local addition beyond available storage before changing the bin", async () => {
  const bin = new MediaBin();
  vi.stubGlobal("navigator", { storage: { estimate: async () => ({ quota: 100, usage: 99 }) } });
  await expect(bin.add(new Blob(["123"], { type: "video/mp4" }), "clip.mp4")).rejects.toThrow(
    /storage.*clip.mp4/,
  );
  expect(bin.additions).toEqual([]);
  bin.dispose();
});

it.each(["pads", "files"])("protects both stores when only %s could not be read", async (bad) => {
  const json = bad === "pads" ? "{" : JSON.stringify(own);
  localStorage.setItem(storage.padKey, json);
  const db = vi.spyOn(storage, "deviceFiles").mockImplementation(async () => {
    if (bad === "files") throw new Error("unavailable");
    return [];
  });
  live.enable();
  await live.loading;
  live.assign(1, null);
  await live.saveBin();
  expect(db).toHaveBeenCalledTimes(1);
  expect(localStorage.getItem(storage.padKey)).toBe(json);
});

it("only an explicit fresh start replaces unread pads and never adopts agent changes", async () => {
  localStorage.setItem(storage.padKey, "{");
  const db = vi.spyOn(storage, "deviceFiles").mockResolvedValue([]);
  live.enable();
  await live.loading;
  expect(live.canResetPads).toBe(true);
  live.assign(1, original, "agent");
  live.assign(2, original);
  expect(localStorage.getItem(storage.padKey)).toBe("{");
  live.resetPads();
  expect(live.canResetPads).toBe(false);
  expect(JSON.parse(localStorage.getItem(storage.padKey)!)).toEqual([
    null,
    original,
    null,
    null,
    null,
    null,
    null,
    null,
  ]);
  expect(db).toHaveBeenCalledTimes(1);
  live.assign(3, original);
  expect(JSON.parse(localStorage.getItem(storage.padKey)!)[2]).toEqual(original);
});

it("does not enable writing unread files when replacing pads", async () => {
  localStorage.setItem(storage.padKey, "{");
  const db = vi.spyOn(storage, "deviceFiles").mockRejectedValue(new Error("offline"));
  live.enable();
  await live.loading;
  live.resetPads();
  expect(await live.saveBin()).toBe(false);
  expect(db).toHaveBeenCalledTimes(1);
  expect(live.storageNote).toMatch(/storage|files/i);
});

it("publishes a temporary pad after Allow agents even if the previous show's files arrive last", async () => {
  let finish!: (files: Addition[]) => void;
  const db = vi.spyOn(storage, "deviceFiles").mockResolvedValue([]);
  db.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  live.enable();
  const previous = live.loading;
  live.safety("takeover");
  live.restorePads();
  live.end();
  live.allow();
  const seen: boolean[] = [];
  const off = live.subscribe(() => seen.push(live.temporary));
  try {
    expect(await binCall({ action: "assign", pad: 1, content: original })).toMatchObject({
      pads: own,
    });
    expect(seen.at(-1)).toBe(true);
    finish([]);
    await previous;
    expect(live.temporary).toBe(true);
    await live.keepSet();
    expect(seen.at(-1)).toBe(false);
    live.end();
    live.enable();
    await live.loading;
    expect(live.pads).toEqual(own);
  } finally {
    off();
  }
});
