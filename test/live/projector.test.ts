import { it, expect, afterEach } from "vitest";
import { Projector } from "@src/live/projector";
import { surface } from "@src/live/projection";
import { pack, unpack } from "@src/live/sets";
import { LiveSession } from "@src/live/session";
import { createTools, type WebMCPBindings } from "@src/webmcp/tools";
const size = { width: 1920, height: 1080, display: "wall" };
afterEach(() => localStorage.clear());
it("requires re-arming a changed output, undoes edits and protects saved maps from temporary replacements", async () => {
  let target = size;
  const p = new Projector(
    () => target,
    () => {},
  );
  p.edit([surface()]);
  p.keep();
  p.edit([{ ...surface(), on: false }]);
  p.undo();
  expect(p.layers[0].on).toBe(true);
  p.edit([], true);
  expect(p.layers).toEqual([]);
  p.restore();
  expect(p.layers).toHaveLength(1);
  expect(p.active).toBe(true);
  target = { ...target, display: "other" };
  expect(p.active).toBe(false);
  expect(p.warning).toMatch(/display/);
  p.checkScreen();
  p.edit([surface()]);
  expect(p.active).toBe(false);
  const blob = await pack(Array(8).fill(null), [], [], p.layout!);
  const result = await unpack({
    size: blob.size,
    text: () =>
      new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.readAsText(blob);
      }),
  } as Blob);
  expect(result.layout).toEqual({ ...size, surfaces: [surface()] });
  p.dispose();
});
it("validates agent projection before publishing and blocks changes after takeover", async () => {
  const live = new LiveSession(() => ({ canvas: null, source: null, steps: [] }));
  try {
    const tool = createTools({ live } as WebMCPBindings).find((t) => t.name.endsWith(".liveCue"))!;
    const call = (args: object) => tool.execute(args);
    expect(await call({ action: "checkProjection", surfaces: [surface()] })).toMatchObject({
      valid: true,
    });
    expect(await call({ action: "projection", surfaces: [surface()] })).toHaveProperty("error");
    live.enable();
    const p = live.output!.projection;
    Object.defineProperty(p, "target", { get: () => size });
    expect(await call({ action: "projection", surfaces: [surface()] })).toMatchObject({
      status: "done",
    });
    expect(p.temporary).toBe(true);
    expect(await call({ action: "projection", surfaces: [], when: "nextBar" })).toMatchObject({
      status: "pending",
    });
    expect(
      await call({ action: "projection", surfaces: [{ ...surface(), on: "yes" }] }),
    ).toHaveProperty("error");
    live.safety("takeover");
    expect(await call({ action: "projection", surfaces: [] })).toHaveProperty("error");
    expect(p.layers.length).toBe(1);
  } finally {
    live.end();
  }
});
it("aborting the scan releases the track once even during camera startup", async () => {
  const { scan } = await import("@src/live/scan");
  const { vi } = await import("vitest");
  const stop = vi.fn();
  const play = Promise.withResolvers<void>();
  const p = new Projector(
    () => size,
    () => {},
  );
  vi.stubGlobal("navigator", {
    mediaDevices: { getUserMedia: async () => ({ getTracks: () => [{ stop }] }) },
  });
  vi.spyOn(HTMLVideoElement.prototype, "play").mockReturnValue(play.promise);
  try {
    const task = scan(p, "", () => {});
    await Promise.resolve();
    p.scan!.abort();
    expect(stop).toHaveBeenCalledOnce();
    play.resolve();
    await expect(task).rejects.toThrow();
    expect(p.pattern).toBeNull();
    expect(p.scan).toBeNull();
    expect(stop).toHaveBeenCalledOnce();
  } finally {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  }
});
it("keeps the projector frame on GL loss and recovers without warping the flat preview", async () => {
  const { vi } = await import("vitest");
  const { Output } = await import("@src/live/output");
  const { initialShow, submit } = await import("@src/live/show");
  const popup = Object.assign(new EventTarget(), {
    document: document.implementation.createHTMLDocument(),
    screen: { width: 800, height: 600 },
    innerWidth: 800,
    innerHeight: 600,
    close: vi.fn(),
  });
  vi.spyOn(window, "open").mockReturnValue(popup as unknown as Window);
  const output = new Output(),
    s = initialShow(5000);
  try {
    output.open(false, () => {});
    const map = output.projection;
    map.edit([surface()]);
    const warped = document.createElement("canvas"),
      flat = document.createElement("canvas");
    flat.width = 128;
    warped.width = 222;
    const render = vi.spyOn(map, "render").mockReturnValue(warped);
    output.frame(flat, "first", s);
    expect(output.picture.width).toBe(128);
    expect(output.projected.width).toBe(222);
    render.mockImplementationOnce(() => {
      throw new Error("Lost context");
    });
    warped.width = 333;
    output.frame(flat, "first", s);
    expect(output.projected.width).toBe(222);
    output.paint(s);
    expect(output.projected.width).toBe(333);
    const remembered = submit(s, { action: "remember" }, "person");
    output.paint(remembered);
    warped.width = 400;
    output.frame(flat, "first", remembered);
    expect(output.projected.width).toBe(400);
    output.paint(submit(remembered, { action: "safe", on: true }, "person"));
    expect(output.projected.width).toBe(333);
    const freeze = submit(s, { action: "freeze", on: true }, "person");
    warped.width = 444;
    output.paint(freeze);
    expect(output.projected.width).toBe(333);
  } finally {
    output.dispose();
    vi.restoreAllMocks();
  }
});
