import { expect, it, vi } from "vitest";
import { Output } from "@src/live/output";
import { initialShow } from "@src/live/show";

it("moves the clean window, forwards keys only while open and frees both surfaces", async () => {
  const doc = document.implementation.createHTMLDocument();
  const popup = Object.assign(new EventTarget(), {
    document: doc,
    moveTo: vi.fn(),
    resizeTo: vi.fn(),
    close: vi.fn(),
    closed: false,
  });
  const screen = { availLeft: 0, availTop: 0, availWidth: 800, availHeight: 600 };
  vi.spyOn(window, "open").mockReturnValue(popup as unknown as Window);
  vi.stubGlobal("screen", { isExtended: true });
  vi.stubGlobal("getScreenDetails", async () => ({
    currentScreen: screen,
    screens: [screen, { ...screen, availLeft: 800 }],
  }));
  const key = vi.fn();
  const output = new Output();
  try {
    output.frame(document.createElement("canvas"), "one", initialShow(0));
    output.open(false, key);
    await Promise.resolve();
    expect(popup.moveTo).toHaveBeenCalledWith(800, 0);
    expect(popup.resizeTo).toHaveBeenCalledWith(800, 600);
    expect(doc.body.children).toHaveLength(1);
    const surface = doc.querySelector("canvas")!;
    expect(surface.style.cursor).toBe("none");
    doc.dispatchEvent(new KeyboardEvent("keydown", { key: "3" }));
    expect(key).toHaveBeenCalledOnce();
    popup.dispatchEvent(new Event("pagehide"));
    expect(output.where).toBe("preview");
    expect(surface.isConnected).toBe(false);
    doc.dispatchEvent(new KeyboardEvent("keydown", { key: "3" }));
    expect(key).toHaveBeenCalledOnce();
    output.open(false, key);
    output.dispose();
    expect(output.picture.width).toBe(0);
    expect(popup.close).toHaveBeenCalledTimes(2);
  } finally {
    output.dispose();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

it("releases MIDI when permission arrives after the show has ended", async () => {
  const input = { onmidimessage: null, close: vi.fn(async () => {}) };
  const access = { inputs: new Map([["pads", input]]), onstatechange: null };
  const ask = vi.fn(async () => access);
  vi.stubGlobal("navigator", { requestMIDIAccess: ask });
  try {
    const { subscribeShowMidi, getMidiStatus } = await import("utils/midi");
    const stop = subscribeShowMidi(vi.fn());
    expect(getMidiStatus()).toBe("connecting");
    stop();
    await Promise.resolve();
    expect(input.close).toHaveBeenCalledOnce();
    expect(input.onmidimessage).toBeNull();
    expect(access.onstatechange).toBeNull();
    expect(getMidiStatus()).toBe("idle");
  } finally {
    vi.unstubAllGlobals();
  }
});

it("moves outstanding picture work to the visible window and back exactly once", async () => {
  const { pictureFrame, cancelPictureFrame, setPictureWindow, pictureInterval } =
    await import("utils/pictureFrames");
  vi.useFakeTimers();
  const pending: FrameRequestCallback[] = [];
  const popup = {
    requestAnimationFrame: (f: FrameRequestCallback) => pending.push(f),
    cancelAnimationFrame: vi.fn(),
    setInterval: window.setInterval,
    clearInterval: window.clearInterval,
  } as unknown as Window;
  const draw = vi.fn();
  const sound = vi.fn();
  const stop = pictureInterval(sound, 20);
  try {
    pictureFrame(draw);
    setPictureWindow(popup);
    vi.advanceTimersByTime(40);
    expect(draw).not.toHaveBeenCalled();
    expect(sound).toHaveBeenCalledTimes(2);
    pending[0](10);
    expect(draw).toHaveBeenCalledOnce();
    const cancel = pictureFrame(draw);
    pictureFrame(draw);
    setPictureWindow(null);
    cancelPictureFrame(cancel);
    pending.slice(1).forEach((f) => f(15));
    expect(draw).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(40);
    expect(draw).toHaveBeenCalledTimes(2);
    expect(sound).toHaveBeenCalledTimes(4);
  } finally {
    setPictureWindow(null);
    stop();
    vi.useRealTimers();
  }
});

it.each(["blackout", "safe", "freeze"] as const)(
  "a person's %s cuts through a strobe immediately, release is limited",
  async (action) => {
    const { submit } = await import("@src/live/show");
    const image = document.createElement("canvas");
    const output = new Output();
    const probe = vi.spyOn(CanvasRenderingContext2D.prototype, "getImageData");
    let s = { ...initialShow(0), transition: 0 };
    try {
      for (const color of [0, 255, 0, 255, 0]) {
        probe.mockReturnValue({ data: new Uint8ClampedArray(256).fill(color) } as ImageData);
        output.frame(image, "one", s);
      }
      expect(output.limited).toBe(true);
      s = submit(s, { action, on: true }, "person");
      output.paint(s);
      expect(output.limited).toBe(false);
      probe.mockReturnValue({ data: new Uint8ClampedArray(256).fill(255) } as ImageData);
      output.paint(submit(s, { action, on: false }, "person"));
      expect(output.limited).toBe(true);
    } finally {
      probe.mockRestore();
      output.dispose();
    }
  },
);

it("falls back to a fade after a broken mix and ignores a late shader after a cut", async () => {
  const { TransitionRenderer } = await import("@src/live/transitions");
  const render = vi.spyOn(TransitionRenderer.prototype, "render");
  const a = document.createElement("canvas"),
    b = document.createElement("canvas");
  const output = new Output(),
    s = initialShow(0);
  const effect = { type: "custom" as const, shader: "broken" };
  output.frame(a, "A", s);
  const frames = vi.spyOn(output, "frame");
  try {
    render.mockRejectedValueOnce(new Error("Line 1"));
    output.mix(a, b, 0.5, s, effect);
    await vi.waitFor(() => expect(output.transitionError).toMatch(/Line 1.*fade/));
    output.mix(a, b, 0.5, s, effect);
    expect(frames).toHaveBeenCalledOnce();
    let finish!: (image: HTMLCanvasElement) => void;
    render.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    output.mix(a, b, 0.7, s, { type: "wipe" });
    output.cut();
    output.frame(b, "B", s);
    finish(a);
    await Promise.resolve();
    expect(frames).toHaveBeenCalledTimes(2);
  } finally {
    output.dispose();
    vi.restoreAllMocks();
  }
});

it("keeps running the GL checks after a transition fails", async () => {
  const { checkTransitions } = await import("@src/gl-smoke/transitions");
  const { TransitionRenderer } = await import("@src/live/transitions");
  const render = vi
    .spyOn(TransitionRenderer.prototype, "render")
    .mockImplementation(async (a, b, t) => {
      if (t === 0) return a;
      if (t === 1) return b;
      throw new Error("draw failed");
    });
  const record = vi.fn();
  try {
    await checkTransitions(record);
    expect(record).toHaveBeenCalledWith("Transition", "luma", {
      ok: false,
      reason: expect.stringContaining("draw failed"),
    });
    expect(record).toHaveBeenCalledWith("Transition", "invalid shader endpoints", { ok: true });
  } finally {
    render.mockRestore();
  }
});

it("uses the same frame through a timed pad fade, with native cuts at either end", () => {
  const output = new Output();
  const wide = document.createElement("canvas");
  wide.width = 1920;
  wide.height = 1080;
  const square = document.createElement("canvas");
  square.width = square.height = 720;
  const s = { ...initialShow(0), bpm: 120, transition: 2 };
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  try {
    output.frame(wide, "wide", s);
    output.frame(square, "square", s);
    expect(output.picture).toMatchObject({ width: 1920, height: 1080 });
    output.paint({ ...s, now: 500 });
    expect(output.picture).toMatchObject({ width: 1920, height: 1080 });
    output.paint({ ...s, now: 1000 });
    expect(output.picture).toMatchObject({ width: 720, height: 720 });
  } finally {
    output.dispose();
    vi.unstubAllGlobals();
  }
});
