import { afterEach, expect, it, vi } from "vitest";
import { WebMCPAccess, WEBMCP_TOOL_COUNT, type WebMCPBindings } from "@src/webmcp";
import type { WebMCPTool } from "@src/webmcp/tools";
import { LiveSession } from "@src/live/session";

const live = new LiveSession(() => ({ canvas: null, source: null, steps: null }));
const bindings = {
  live,
  getFilterList: () => [],
  getState: () => ({ videoVolume: 1, videoPlaybackRate: 1 }),
  getActions: () => ({}),
} as unknown as WebMCPBindings;
function host() {
  const tools = new Map<string, WebMCPTool>();
  Object.defineProperty(document, "modelContext", {
    configurable: true,
    value: {
      registerTool: (tool: WebMCPTool) => tools.set(tool.name, tool),
      unregisterTool: (name: string) => tools.delete(name),
    },
  });
  return tools;
}
const cleanups: (() => void)[] = [];
function start(app = bindings) {
  const access = new WebMCPAccess();
  cleanups.push(access.connect(app));
  return access;
}
afterEach(() => {
  for (const off of cleanups.splice(0)) off();
  live.end();
  live.allow();
  localStorage.clear();
  delete document.modelContext;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
it("starts on, remembers off and gives fresh tools without reviving stale callbacks", async () => {
  const tools = host();
  const access = start();
  expect(access.read()).toMatchObject({ phase: "ready", registered: WEBMCP_TOOL_COUNT });
  const stale = tools.get("ditherer.liveCue")!;
  access.setEnabled(false);
  expect(tools.size).toBe(0);
  expect(access.read().phase).toBe("off");
  cleanups.pop()!();
  const reopened = start();
  expect(reopened.read().phase).toBe("off");
  expect(tools.size).toBe(0);
  reopened.setEnabled(true);
  expect(tools.size).toBe(WEBMCP_TOOL_COUNT);
  await expect(stale.execute({ action: "start" })).resolves.toHaveProperty("error");
  expect(live.active()).toBe(false);
  await expect(tools.get(stale.name)!.execute({ action: "start" })).resolves.toMatchObject({
    status: "done",
  });
});
it("cannot change the device preference through an unsupported host", () => {
  const access = start();
  expect(access.read()).toMatchObject({ phase: "unsupported", supported: false });
  access.setEnabled(false);
  cleanups.pop()!();
  const tools = host();
  start();
  expect(tools.size).toBe(WEBMCP_TOOL_COUNT);
});
it("cancels only an agent's cues, leaves the picture running and preserves manual takeover", async () => {
  const tools = host();
  const access = start();
  const cue = () => tools.get("ditherer.liveCue")!.execute({ action: "stop", when: "nextBar" });
  await cue();
  live.cue({ action: "tempo", bpm: 130, when: "nextBar" });
  access.setEnabled(false);
  expect(live.active()).toBe(true);
  expect(live.show.running).toBe(true);
  expect(live.show.queue.map((c) => c.driver)).toEqual(["person"]);
  expect(live.show.results.at(-1)?.status).toBe("cancelled");
  access.setEnabled(true);
  expect(await cue()).toMatchObject({ status: "pending" });
  live.safety("takeover");
  access.setEnabled(false);
  access.setEnabled(true);
  expect(await cue()).toHaveProperty("error");
});
it("refuses a call in flight immediately and prevents a late response from loading media", async () => {
  const tools = host();
  const openFile = vi.fn();
  const access = start({ ...bindings, openFile });
  let finish!: (response: Response) => void;
  const delayed = new Promise<Response>((resolve) => (finish = resolve));
  const fetch = vi.fn(() => delayed);
  vi.stubGlobal("fetch", fetch);
  const pending = tools.get("ditherer.loadMedia")!.execute({ url: "https://example.org/clip.mp4" });
  access.setEnabled(false);
  expect(await pending).toHaveProperty("error");
  expect(fetch).toHaveBeenCalledWith(
    expect.any(String),
    expect.objectContaining({ signal: expect.objectContaining({ aborted: true }) }),
  );
  access.setEnabled(true);
  finish(new Response("late"));
  await delayed;
  await Promise.resolve();
  await Promise.resolve();
  expect(openFile).not.toHaveBeenCalled();
});
it("a pending bin assignment cannot land after off and back on", async () => {
  const tools = host();
  const access = start();
  live.enable();
  await live.loading;
  let finish!: () => void;
  live.loading = new Promise<void>((resolve) => (finish = resolve));
  const pending = tools
    .get("ditherer.liveBin")!
    .execute({ action: "assign", pad: 1, content: { action: "look", preset: "Amber Terminal" } });
  access.setEnabled(false);
  access.setEnabled(true);
  finish();
  expect(await pending).toHaveProperty("error");
  expect(live.pads[0]).toBeNull();
  expect(live.show.agent).toBe("idle");
});

it("drops a registration that resolves after a restart without removing its replacement", async () => {
  const tools = host();
  const context = document.modelContext!;
  const add = context.registerTool;
  let finish!: () => void;
  const registering = new Promise<void>((resolve) => (finish = resolve));
  let old: AbortSignal | undefined;
  context.registerTool = (tool, options) => {
    add(tool);
    if (!old) {
      old = options?.signal;
      return registering;
    }
  };
  const access = start();
  expect(access.read().phase).toBe("registering");
  access.setEnabled(false);
  expect(old?.aborted).toBe(true);
  expect(tools.size).toBe(0);
  access.setEnabled(true);
  finish();
  await registering;
  expect(tools.size).toBe(WEBMCP_TOOL_COUNT);
  expect(access.read().phase).toBe("ready");
});

it("stops the agent's bin transfer and keeps a person's transfer running", async () => {
  const tools = host();
  const access = start();
  const url = "https://example.org/clip.mp4";
  const signals: AbortSignal[] = [];
  vi.stubGlobal(
    "fetch",
    (_url: string, { signal }: { signal: AbortSignal }) =>
      new Promise<Response>((_, reject) => {
        signals.push(signal);
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      }),
  );
  live.enable();
  await live.loading;
  const adding = tools.get("ditherer.liveBin")!.execute({ action: "add", url });
  await Promise.resolve();
  access.setEnabled(false);
  expect(signals[0]?.aborted).toBe(true);
  expect(await adding).toHaveProperty("error");
  expect(live.bin.additions).toHaveLength(0);
  access.setEnabled(true);
  const personal = live.bin.add(url, "Mine", "person");
  access.setEnabled(false);
  expect(signals[1]?.aborted).toBe(false);
  live.end();
  await expect(personal).rejects.toThrow();
  expect(signals[1]?.aborted).toBe(true);
});

it("ends a pending video export and releases capture tracks and timers", async () => {
  const tools = host();
  const stop = vi.fn(),
    stopRecording = vi.fn();
  const canvas = Object.assign(document.createElement("canvas"), {
    captureStream: () => ({ getTracks: () => [{ stop }], getVideoTracks: () => [] }),
  });
  const access = start({ ...bindings, getOutputCanvas: () => canvas });
  vi.useFakeTimers();
  vi.stubGlobal(
    "MediaRecorder",
    class {
      static isTypeSupported = () => true;
      start() {}
      stop = stopRecording;
    },
  );
  try {
    const pending = tools
      .get("ditherer.exportVideo")!
      .execute({ durationSeconds: 10, download: true });
    await Promise.resolve();
    access.setEnabled(false);
    expect(await pending).toHaveProperty("error");
    expect(stopRecording).toHaveBeenCalledOnce();
    expect(stop).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it("accepts a device preference change from another tab and stops listening on teardown", () => {
  const tools = host();
  const access = start();
  const update = (value: string) => {
    localStorage.setItem("ditherer.webmcp", value);
    window.dispatchEvent(new StorageEvent("storage", { key: "ditherer.webmcp", newValue: value }));
  };
  update("off");
  expect(tools.size).toBe(0);
  update("on");
  expect(tools.size).toBe(WEBMCP_TOOL_COUNT);
  cleanups.pop()!();
  update("off");
  expect(access.read().phase).toBe("ready");
  expect(tools.size).toBe(0);
});

it("never starts a download from an image encoded after revocation", async () => {
  const tools = host();
  const canvas = document.createElement("canvas");
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  const release = vi.fn();
  let encoded!: BlobCallback;
  vi.spyOn(canvas, "toBlob").mockImplementation((callback) => {
    encoded = callback;
  });
  const access = start({
    ...bindings,
    getOutputCanvas: () => canvas,
    holdQuality: async () => release,
  });
  const pending = tools.get("ditherer.exportImage")!.execute({ download: true });
  await Promise.resolve();
  access.setEnabled(false);
  expect(await pending).toHaveProperty("error");
  access.setEnabled(true);
  encoded(new Blob(["image"]));
  await vi.waitFor(() => expect(release).toHaveBeenCalledOnce());
  expect(click).not.toHaveBeenCalled();
});
