import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
});
it("selects a single tempo port, freewheels on unplug, rejects light echoes before learning and releases ports", async () => {
  const port = (name: string) => ({
    name,
    state: "connected",
    close: vi.fn(async () => {}),
    onmidimessage: null as null | ((e: { data: Uint8Array; timeStamp: number }) => void),
  });
  const dj = port("DJ"),
    pads = port("Pads");
  const input = (p: typeof dj, timeStamp: number, ...data: number[]) =>
    p.onmidimessage!({ data: new Uint8Array(data), timeStamp });
  const sent: number[][] = [];
  const lights = {
    ...port("Pads"),
    send: (data: number[]) => {
      sent.push(data);
      if (pads.onmidimessage) input(pads, performance.now(), ...data);
    },
  };
  const access = {
    inputs: new Map([
      ["pads", pads],
      ["dj", dj],
    ]),
    outputs: new Map([["controller", lights]]),
    onstatechange: null as null | (() => void),
  };
  vi.stubGlobal("navigator", { requestMIDIAccess: vi.fn(async () => access) });
  const { LiveSession } = await import("@src/live/session");
  const { createTools } = await import("@src/webmcp/tools");
  const { subscribeMidiControls } = await import("utils/midi");
  const mapped = vi.fn(),
    detach = subscribeMidiControls(mapped);
  const canvas = document.createElement("canvas");
  vi.useFakeTimers();
  const live = new LiveSession(() => ({ canvas, steps: [], source: canvas }));
  const run = (args: object) =>
    createTools({ live } as never)
      .find((t) => t.name === "ditherer.liveCue")!
      .execute(args);
  try {
    expect(await run({ action: "midiClock", device: "dj" })).toHaveProperty("error");
    live.enable();
    live.midi(true);
    await vi.advanceTimersByTimeAsync(100);
    expect(await run({ action: "midi" })).toMatchObject({ inputs: [{ id: "pads" }, { id: "dj" }] });
    expect(live.show.clockInput).toBeNull();
    expect(sent).toEqual([]);
    expect(await run({ action: "midiClock", device: "absent" })).toHaveProperty("error");
    expect(await run({ action: "midiClock", device: "dj" })).toMatchObject({ status: "done" });
    for (let i = 0; i < 60; i++) {
      await vi.advanceTimersByTimeAsync(25);
      input(dj, performance.now(), 248);
      input(pads, performance.now(), 250);
    }
    expect(live.read().clock).toMatchObject({ sync: "following", bpm: 100 });
    dj.state = "disconnected";
    access.onstatechange!();
    expect(dj.onmidimessage).toBeNull();
    const before = live.show.beats;
    await vi.advanceTimersByTimeAsync(1200);
    expect(live.read().clock.sync).toBe("disconnected");
    expect(live.show.beats - before).toBeCloseTo(2, 1);
    dj.state = "connected";
    access.onstatechange!();
    expect(live.syncStatus).toBe("waiting");
    input(dj, performance.now(), 242, 32, 0);
    input(dj, performance.now(), 251);
    expect(live.read().clock.bar).toBe(3);
    live.cue({ action: "tempo", bpm: 90 });
    input(dj, performance.now(), 250);
    expect(live.read().clock).toMatchObject({ bar: 3, bpm: 90, tempoFrom: "person" });
    live.assign(1, { action: "look", preset: "Amber Terminal" });
    live.setLights("controller", { ...live.lightConfig, first: 36, ring: 10 });
    await vi.advanceTimersByTimeAsync(500);
    expect(sent).toHaveLength(9);
    expect(sent).toContainEqual([144, 36, 15]);
    expect(live.show.blackout).toBe(false);
    expect(mapped).not.toHaveBeenCalled();
    live.safety("blackout");
    await vi.advanceTimersByTimeAsync(110);
    expect(sent.slice(-8).every((msg) => msg[2] === 1)).toBe(true);
    lights.state = "disconnected";
    access.onstatechange!();
    expect(sent.slice(-8).every((msg) => msg[2] === 0)).toBe(true);
    expect(lights.close).toHaveBeenCalledOnce();
    lights.state = "connected";
    access.onstatechange!();
    await vi.advanceTimersByTimeAsync(110);
    expect(sent).toContainEqual([144, 43, 1]);
    live.end();
    expect(sent.slice(-8).every((msg) => msg[2] === 0)).toBe(true);
    expect(access.onstatechange).toBeNull();
    expect(pads.onmidimessage).toBeNull();
    expect(lights.close).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    live.end();
    detach();
  }
});
