import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const audio = vi.hoisted(() => ({
  snapshot: {} as Record<string, unknown>,
  subscriber: null as null | ((channel: string) => void),
  listDevices: vi.fn(),
  requestDevices: vi.fn(),
  update: vi.fn(),
}));

vi.mock("utils/audioVizBridge", () => ({
  getAudioVizSnapshot: () => audio.snapshot,
  getAudioVizVideo: () => null,
  listAudioInputDevices: audio.listDevices,
  requestMicPermissionAndList: audio.requestDevices,
  resetAudioVizTempo: vi.fn(),
  tapDownbeat: vi.fn(),
  subscribeAudioViz: (subscriber: (channel: string) => void) => {
    audio.subscriber = subscriber;
    return () => {
      audio.subscriber = null;
    };
  },
  updateAudioVizChannel: audio.update,
}));

vi.mock("components/AudioBeatStrip", () => ({
  default: ({ channel }: { channel: string }) => <div data-testid="beat-strip">{channel}</div>,
}));

vi.mock("components/AudioBpmReadout", () => ({
  default: ({ snapshot }: { snapshot: { detectedBpm: number | null } }) => (
    <span data-testid="bpm-readout">{snapshot.detectedBpm ?? "waiting"}</span>
  ),
}));

import AudioVizControls from "components/AudioVizControls";
import { installDomStubs } from "../ui/domStubs";
import { choose, control, optionLabels, toggle } from "./uiDrivers";

const metrics = (level = 0, peakDecay = 0) => ({ level, peakDecay });

const snapshot = (overrides: Record<string, unknown> = {}) => ({
  enabled: false,
  source: "microphone",
  normalize: false,
  autoGainInput: false,
  deviceId: null,
  bpmOverride: null,
  status: "idle",
  error: null,
  deviceLabel: null,
  detectedBpm: null,
  tempoStatus: "idle",
  tempoWarmupProgress: 0,
  rawMetrics: metrics(),
  normalizedMetrics: metrics(),
  metrics: metrics(),
  ...overrides,
});

const device = (deviceId: string, label: string): MediaDeviceInfo => ({
  deviceId,
  label,
  kind: "audioinput",
  groupId: "group",
  toJSON: () => ({}),
});

describe("AudioVizControls state boundaries", () => {
  let container: HTMLDivElement;
  let root: Root;
  let mediaDevices: {
    addEventListener: ReturnType<typeof vi.fn>;
    removeEventListener: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    installDomStubs();
    audio.snapshot = snapshot();
    audio.subscriber = null;
    audio.listDevices.mockReset().mockResolvedValue([]);
    audio.requestDevices.mockReset().mockResolvedValue([]);
    audio.update.mockReset().mockResolvedValue(undefined);
    mediaDevices = { addEventListener: vi.fn(), removeEventListener: vi.fn() };
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: mediaDevices });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
  });

  const mount = async () => {
    await act(async () => {
      root.render(<AudioVizControls channel="chain" />);
      await Promise.resolve();
      await Promise.resolve();
    });
  };

  const openOptions = () =>
    act(() =>
      Array.from(container.querySelectorAll("button"))
        .find((button) => button.getAttribute("aria-label") === "Options")!
        .click(),
    );

  it("offers microphone access only for the selected source", async () => {
    audio.listDevices.mockResolvedValue([device("", "")]);
    for (const source of ["none", "clock", "audio"]) {
      const session = { show: { source }, subscribe: () => () => {} } as never;
      await act(async () => root.render(<AudioVizControls session={session} channel="chain" />));
      expect(container.textContent?.includes("Allow access")).toBe(source === "audio");
    }
  });

  it("lists labelled microphones, selects a device, and cleans up device listeners", async () => {
    const microphones = [device("mic-1", "Studio mic"), device("mic-2", "")];
    audio.listDevices.mockResolvedValue(microphones);
    audio.requestDevices.mockResolvedValue(microphones);
    await mount();
    openOptions();

    expect(await optionLabels("Microphone")).toEqual(["Default", "Studio mic", "Microphone 2"]);
    expect(mediaDevices.addEventListener).toHaveBeenCalledWith(
      "devicechange",
      expect.any(Function),
    );

    await choose("Microphone", "Studio mic");
    expect(audio.update).toHaveBeenCalledWith("chain", {
      source: "microphone",
      deviceId: "mic-1",
      enabled: true,
    });

    act(() => root.unmount());
    expect(mediaDevices.removeEventListener).toHaveBeenCalledWith(
      "devicechange",
      expect.any(Function),
    );
    root = createRoot(container);
  });

  it("renders live display metrics and forwards source and normalization changes", async () => {
    audio.snapshot = snapshot({
      enabled: true,
      source: "display",
      deviceLabel: "Shared audio",
      normalize: true,
      status: "live",
      detectedBpm: 128.4,
      rawMetrics: metrics(1.4, -0.2),
    });
    await mount();
    openOptions();

    expect(container.textContent).toContain("Listening to Shared audio");
    expect(container.querySelector('[data-testid="beat-strip"]')?.textContent).toBe("chain");
    expect(container.querySelector('[data-testid="bpm-readout"]')?.textContent).toBe("128.4");
    expect(
      container.querySelector<HTMLElement>('[data-part="meter"] [style*="width"]')?.style.width,
    ).toBe("100%");
    expect((control("switch", "Automatic gain") as HTMLButtonElement).disabled).toBe(true);

    toggle("Listen");
    toggle("Normalize sounds");
    expect(audio.update).toHaveBeenCalledWith("chain", { enabled: false });
    expect(audio.update).toHaveBeenCalledWith("chain", { normalize: false });

    await choose("Source", "Microphone");
    expect(audio.update).toHaveBeenCalledWith("chain", { source: "microphone", enabled: true });

    audio.snapshot = snapshot({ enabled: true, source: "microphone", status: "live" });
    await act(async () => {
      audio.subscriber?.("chain");
      await Promise.resolve();
    });
    toggle("Automatic gain");
    expect(audio.update).toHaveBeenCalledWith("chain", { autoGainInput: true });
  });

  it("shows connecting, error, permission, and stale-device states after subscriptions", async () => {
    audio.snapshot = snapshot({ enabled: true, status: "connecting" });
    await mount();
    expect(container.textContent).toContain("Connecting");

    audio.snapshot = snapshot({
      // As the bridge reports it: a failed start also turns listening off.
      enabled: false,
      status: "error",
      error: "Microphone denied",
      deviceId: "gone",
      deviceLabel: "Missing mic",
    });
    await act(async () => {
      audio.subscriber?.("screensaver");
      expect(container.textContent).not.toContain("Microphone denied");
      audio.subscriber?.("chain");
      await Promise.resolve();
    });
    expect(container.textContent).toContain("Microphone denied");

    const permission = Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent === "Allow access",
    );
    expect(permission).toBeTruthy();
    audio.requestDevices.mockResolvedValue([device("new", "Granted mic")]);
    await act(async () => {
      permission!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await Promise.resolve();
      await Promise.resolve();
    });
    openOptions();
    expect(control("combobox", "Microphone").textContent).toContain("Missing mic (not listed)");
    expect(await optionLabels("Microphone")).toContain("Granted mic");
  });

  it("explains a missing tempo and defers manual input to the shared clock", async () => {
    const live = (overrides: Record<string, unknown>) =>
      snapshot({ enabled: true, status: "live", ...overrides });
    const publish = async (next: Record<string, unknown>) => {
      audio.snapshot = next;
      await act(async () => audio.subscriber?.("chain"));
    };
    await mount();
    openOptions();
    expect(container.textContent).toContain("Audio is off");
    await publish(live({ tempoStatus: "warmup", tempoWarmupProgress: 0.42 }));
    expect(container.textContent).toContain("Listening, 42%");
    await publish(live({ tempoStatus: "silent" }));
    expect(container.textContent).toContain("too quiet to detect");
    await publish(live({ tempoStatus: "searching" }));
    expect(container.textContent).toContain("No steady beat");

    await publish(live({ tempoStatus: "locked", detectedBpm: 300 }));
    expect(container.textContent).not.toContain("No steady beat");
    expect(container.textContent).not.toContain("Set tempo by hand");
  });

  it("survives enumeration and permission failures without exposing rejected state", async () => {
    audio.listDevices.mockRejectedValue(new Error("enumeration failed"));
    audio.requestDevices.mockRejectedValue(new Error("permission failed"));
    await mount();
    expect(container.textContent).toContain("Allow access");
    expect(container.textContent).not.toContain("failed");
  });

  it("ignores async device results after unmount", async () => {
    let resolveList!: (devices: MediaDeviceInfo[]) => void;
    let resolveRequest!: (devices: MediaDeviceInfo[]) => void;
    audio.listDevices.mockReturnValue(
      new Promise((resolve) => {
        resolveList = resolve;
      }),
    );
    audio.requestDevices.mockReturnValue(
      new Promise((resolve) => {
        resolveRequest = resolve;
      }),
    );
    act(() => root.render(<AudioVizControls channel="chain" />));
    act(() => root.unmount());
    root = createRoot(container);
    await act(async () => {
      resolveList([device("late", "Late list")]);
      resolveRequest([device("late", "Late permission")]);
      await Promise.resolve();
    });
    expect(container.textContent).toBe("");
  });
});
