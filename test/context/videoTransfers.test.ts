// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WorkerFilterRequest, WorkerFilterResult } from "@gyng/ditherer-filters/client";
import { VideoTransfers, sendWorkerFrame } from "context/videoTransfers";

describe("playback transfer selection", () => {
  it.each([
    [5, 2, true],
    [5, 5, false],
    [5, 4.9, false],
  ] as const)(
    "compares %s ms bytes with %s ms images after successful GPU frames",
    (pixels, bitmap, want) => {
      const policy = new VideoTransfers();
      const key = "1280x720";
      for (let i = 0; i < 12; i++) {
        expect(policy.next(key)).toBe(false);
        policy.record(key, false, false, false, 2);
      }
      let images = 0;
      for (let i = 0; i < 24; i++) {
        const image = policy.next(key);
        if (image) images++;
        policy.record(key, image, true, image, image ? (images === 1 ? 60 : bitmap) : pixels);
      }
      expect(images).toBeGreaterThan(1);
      expect(policy.next(key)).toBe(want);
      expect(policy.next("640x360")).toBe(false);
      if (want) {
        // After an edit the new worker configuration may still be calibrating.
        policy.record(key, true, false, false, 2);
        expect(policy.next(key)).toBe(false);
        policy.record(key, false, true, false, pixels);
        expect(policy.next(key)).toBe(true);
        policy.record(key, true, true, false, 2);
        expect(policy.next(key)).toBe(false);
      }
    },
  );
});

it("stops trying expensive transfers early but tolerates a cold image and one slow frame", () => {
  for (const staysSlow of [true, false]) {
    const policy = new VideoTransfers();
    const key = "1280x720";
    let images = 0;
    for (let i = 0; i < 16; i++) {
      const image = policy.next(key);
      if (image) images++;
      const time = image ? (images <= 2 || staysSlow ? 65 : 5) : 12;
      policy.record(key, image, true, image, time);
    }
    expect(policy.next(key)).toBe(!staysSlow);
    if (staysSlow) expect(images).toBeLessThan(6);
  }
});

it("measures full-scale branches and masks independently from simple playback", () => {
  const policy = new VideoTransfers();
  const first = { id: "a", filterName: "Invert", displayName: "Invert", options: {} };
  const second = { ...first, id: "b" };
  const line = [first, second];
  const branch = [first, { ...second, branch: { id: "branch", from: "source" as const } }];
  const masked = [first, { ...second, mix: { strength: 0.5 } }];
  const key = policy.key(1280, 720, line, false);
  for (const chain of [branch, masked]) {
    const other = policy.key(1280, 720, chain, false);
    expect(other).not.toBe("");
    expect(other).not.toBe(key);
    expect(policy.key(1280, 720, [...chain, { ...first, resolution: 0.5 }], false)).toBe("");
  }
});

describe("video snapshots", () => {
  afterEach(() => vi.unstubAllGlobals());
  const request = { width: 640, height: 480 } as WorkerFilterRequest;
  const result = {} as WorkerFilterResult;
  const pixels = new Uint8ClampedArray(4);
  const context = {
    canvas: {},
    getImageData: () => ({ data: pixels }),
  } as unknown as CanvasRenderingContext2D;
  it.each(["throw", "reject"])(
    "replays the pixel route if snapshot creation fails (%s)",
    async (mode) => {
      const send = vi.fn(async () => result);
      vi.stubGlobal("createImageBitmap", () => {
        if (mode === "throw") throw Error("unsupported canvas");
        return Promise.reject(Error("no frame"));
      });
      expect(await sendWorkerFrame(context, request, [], send, () => true)).toBe(result);
      expect(send).toHaveBeenCalledWith({ ...request, imageData: pixels.buffer }, [pixels.buffer]);
    },
  );
  it("discards a snapshot after the source changes", async () => {
    const image = { close: vi.fn() };
    const send = vi.fn(async () => result);
    vi.stubGlobal("createImageBitmap", () => Promise.resolve(image));
    let current = true;
    const response = sendWorkerFrame(context, request, [], send, () => current);
    current = false;
    await expect(response).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();
    expect(image.close).toHaveBeenCalledOnce();
  });
});
