import { expect, it, vi, afterEach } from "vitest";
import { MediaBin } from "@src/live/media";
import { pack, unpack } from "@src/live/sets";
import { slots, type Pad } from "@src/live/looks";
import { LiveSession } from "@src/live/session";
import * as render from "utils/renderPreview";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("round trips added files and playable pads together, rejecting malformed sets", async () => {
  const id = "file:123";
  const pads: (Pad | null)[] = slots.map(() => null);
  pads[0] = {
    action: "media",
    media: id,
    effect: { type: "wipe", angle: 90, softness: 0.3 },
    in: 1,
    start: 2,
    out: 4,
    speed: 2,
    loop: false,
  };
  const file = await pack(pads, [
    { id, name: "clip", blob: new Blob(["hello"], { type: "video/mp4" }) },
  ]);
  const read = (file: Blob) =>
    new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = reject;
      reader.readAsText(file);
    });
  const json = await read(file);
  const set = await unpack({ text: async () => json, size: file.size } as Blob);
  expect(set.pads).toEqual(pads);
  expect(await read(set.files[0].blob)).toBe("hello");
  await expect(
    unpack({ text: async () => json.replace('"speed":2', '"speed":20'), size: file.size } as Blob),
  ).rejects.toThrow();
});

it("bounds ready frames, protects the active source and revokes every URL including an unfinished load", async () => {
  vi.useFakeTimers();
  let serial = 0;
  const revoke = vi.fn();
  vi.stubGlobal(
    "URL",
    class extends URL {
      static override createObjectURL = () => "blob:" + ++serial;
      static override revokeObjectURL = revoke;
    },
  );
  const images: HTMLImageElement[] = [];
  vi.stubGlobal("Image", function () {
    const image = document.createElement("img");
    image.width = 120;
    image.height = 60;
    images.push(image);
    return image;
  });
  const bin = new MediaBin();
  for (let i = 0; i < 4; i++) {
    const id = await bin.add(new Blob(["file"], { type: "image/png" }), "image " + i);
    const loading = bin.preload(id);
    expect(bin.slotsUsed).toBe(Math.min(i + 1, bin.slotLimit));
    expect(() => bin.take(id, {})).toThrow(/late/);
    images[i].dispatchEvent(new Event("load"));
    await loading;
    if (!i) bin.commit(bin.take(id, {}));
    if (i === 2) bin.commit(bin.take(id, {}), "B");
  }
  expect(bin.list().filter((i) => i.state === "ready")).toHaveLength(3);
  expect(revoke).toHaveBeenCalledWith("blob:2");
  expect(revoke).not.toHaveBeenCalledWith("blob:1");
  expect(revoke).not.toHaveBeenCalledWith("blob:3");
  const loading = bin.preload(bin.additions[1].id);
  bin.dispose();
  expect(bin.slotsUsed).toBe(0);
  await expect(loading).rejects.toThrow();
  expect(revoke).toHaveBeenCalledTimes(5);
  expect(vi.getTimerCount()).toBe(0);
});

it("discards a filter result after takeover and releases a pending camera grant on end", async () => {
  vi.useFakeTimers();
  const canvas = document.createElement("canvas");
  const live = new LiveSession(() => ({ canvas, source: canvas, steps: [] }));
  let complete!: () => void;
  vi.spyOn(render, "liveRenderer").mockReturnValue({
    draw: () =>
      new Promise((resolve) => {
        complete = () => resolve({ canvas, steps: [] });
      }),
    dispose: vi.fn(),
  });
  const stop = vi.fn();
  let grant!: () => void;
  vi.stubGlobal("navigator", {
    mediaDevices: {
      getUserMedia: () =>
        new Promise((resolve) => {
          grant = () =>
            resolve({
              getTracks: () => [{ stop }],
              getVideoTracks: () => [{ getSettings: () => ({}) }],
            });
        }),
    },
  });
  try {
    const cue = live.cue({ action: "look", preset: "Amber Terminal" }, "agent");
    const pending = live.bin.capture("camera");
    await vi.advanceTimersByTimeAsync(20);
    live.safety("takeover");
    complete();
    await vi.advanceTimersByTimeAsync(20);
    expect(live.read(false, cue?.id).cue).toMatchObject({ status: "failed" });
    expect(live.playing).toBeNull();
    live.end();
    grant();
    await pending;
    expect(stop).toHaveBeenCalledOnce();
  } finally {
    live.end();
  }
});

it("rejects a decode that missed its beat even on catch-up and only reuses a clip after rewind", async () => {
  vi.useFakeTimers();
  const video = document.createElement("video");
  Object.defineProperties(video, {
    videoWidth: { value: 120 },
    videoHeight: { value: 80 },
    duration: { value: 8 },
    readyState: { value: 2 },
  });
  const create = document.createElement.bind(document);
  vi.spyOn(document, "createElement").mockImplementation((tag) =>
    tag === "video" ? video : create(tag),
  );
  vi.spyOn(video, "pause").mockImplementation(() => {});
  vi.spyOn(video, "load").mockImplementation(() => {});
  vi.stubGlobal(
    "URL",
    class extends URL {
      static override createObjectURL = () => "blob:clip";
      static override revokeObjectURL = vi.fn();
    },
  );
  const bin = new MediaBin();
  const id = await bin.add(new Blob(["clip"], { type: "video/mp4" }), "clip");
  const load = bin.preload(id, 1);
  vi.advanceTimersByTime(50);
  video.dispatchEvent(new Event("seeked"));
  await load;
  expect(() => bin.take(id, { start: 1 }, 40)).toThrow(/late/);
  const scene = bin.take(id, { start: 1 }, 50);
  video.currentTime = 4;
  bin.retire(scene);
  expect(video.currentTime).toBe(1);
  expect(() => bin.take(id, { start: 1 })).toThrow(/late/);
  video.dispatchEvent(new Event("seeked"));
  await bin.preload(id, 1);
  expect(bin.take(id, { start: 1 }).range?.start).toBe(1);
  bin.dispose();
  expect(vi.getTimerCount()).toBe(0);
});

it("stops capture and releases the decoder if the camera never starts playing", async () => {
  vi.useFakeTimers();
  const stop = vi.fn();
  vi.stubGlobal("navigator", {
    mediaDevices: {
      getUserMedia: async () => ({
        getTracks: () => [{ stop }],
        getAudioTracks: () => [],
        getVideoTracks: () => [{ getSettings: () => ({}) }],
      }),
    },
  });
  vi.spyOn(HTMLVideoElement.prototype, "play").mockImplementation(() => new Promise(() => {}));
  vi.spyOn(HTMLVideoElement.prototype, "pause").mockImplementation(() => {});
  vi.spyOn(HTMLVideoElement.prototype, "load").mockImplementation(() => {});
  const bin = new MediaBin();
  try {
    const pending = bin.capture("camera").catch((error: Error) => error.message);
    await vi.advanceTimersByTimeAsync(1);
    expect(bin.decoders).toBe(1);
    await vi.advanceTimersByTimeAsync(20000);
    expect(stop).toHaveBeenCalledOnce();
    expect(bin.decoders).toBe(0);
    expect(await pending).toMatch(/timed out/);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    bin.dispose();
  }
});
