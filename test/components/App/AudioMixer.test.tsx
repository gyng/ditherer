import React, { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AudioMixer } from "components/App/AudioMixer";
import { installDomStubs } from "../../ui/domStubs";
import { choose, control, slide, toggle } from "../uiDrivers";
import { SlideshowDetails } from "components/App/SlideshowDetails";
import {
  setGlobalAudioVizModulation,
  type AudioVizConnection,
  type AudioVizMetric,
  type AudioVizSnapshot,
} from "utils/audioVizBridge";
import {
  notifyScreensaverChainSwap,
  notifyScreensaverVideoSwap,
  resetScreensaverSwapMarkers,
} from "utils/randomCycleBridge";

const rangeOptions = [
  ["amount", { label: "Amount", range: [0, 10], step: 1 }],
  ["fine", { targetLabel: "Fine tune", range: [-1, 1], step: 0.05 }],
  ["continuous", { label: "Continuous", range: [0, 1] }],
  ["invalid", { label: "Invalid", range: [0, 1] }],
] as const;

const initialConnections: AudioVizConnection[] = [
  { metric: "level", target: "amount", weight: 0.5 },
  { metric: "bass", target: "fine", weight: -0.25 },
  { metric: "mid", target: "missing", weight: 0.1 },
];

let root: Root;
let container: HTMLDivElement;

const named = (name: string) =>
  document.querySelector<HTMLElement>(`button[aria-label="${name}"]`)!;
const button = (text: string) =>
  [...document.querySelectorAll("button")].find((element) => element.textContent === text)!;
const click = (element: Element) =>
  act(() => element.dispatchEvent(new MouseEvent("click", { bubbles: true })));
const connected = () =>
  [...container.querySelectorAll('button[aria-label^="Remove "]')].map((node) =>
    node.getAttribute("aria-label"),
  );
const setting = (name: string) => container.querySelector(`section[aria-label="${name}"]`)!;
const announced = () => container.querySelector("[aria-live=polite]")!.textContent;
const type = (field: HTMLInputElement, value: string) =>
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });

const Harness = ({
  options = rangeOptions,
  connections: initial = initialConnections,
}: {
  options?: readonly unknown[];
  connections?: AudioVizConnection[];
}) => {
  const [connections, setConnections] = useState(initial);
  const [normalized, setNormalized] = useState<AudioVizMetric[]>(["level"]);
  return (
    <AudioMixer
      channel="chain"
      rangeOptions={options as never}
      optionValues={{ amount: 4, fine: 0.25, continuous: 0.5, invalid: Number.NaN }}
      connections={connections}
      normalizedMetrics={normalized}
      onNormalizedMetricsChange={setNormalized}
      onConnectionsChange={setConnections}
    />
  );
};

beforeEach(() => {
  installDomStubs();
  resetScreensaverSwapMarkers();
  setGlobalAudioVizModulation("screensaver", null);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  setGlobalAudioVizModulation("screensaver", null);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("AudioMixer", () => {
  it("lists each setting with the sounds that move it and how far", async () => {
    await act(async () => root.render(<Harness />));
    expect(connected()).toEqual(["Remove Level from Amount", "Remove Bass from Fine tune"]);
    // 4, plus half of the 0 to 10 range at full level.
    expect(setting("Amount").textContent).toContain("4 to 9");
    expect(setting("Fine tune").textContent).toContain("0.25 to -0.25");
    expect(setting("Continuous").textContent).toBe("Continuous0.5");
  });

  it("adds a sound, leaves it out of the next choice, and removes it", async () => {
    await act(async () => root.render(<Harness />));
    await act(async () => named("Connect Continuous").click());
    type(document.querySelector<HTMLInputElement>("[cmdk-input]")!, "bass");
    const items = () => [...document.querySelectorAll("[cmdk-item]")].map((n) => n.textContent);
    expect(items()).toEqual(["Bass", "Bass envelope"]);
    click(document.querySelector("[cmdk-item]")!);
    expect(connected()).toContain("Remove Bass from Continuous");
    expect(announced()).toBe("Bass now moves Continuous.");

    await act(async () => named("Connect Continuous").click());
    expect(items()).not.toContain("Bass");

    click(named("Remove Bass from Continuous"));
    expect(connected()).not.toContain("Remove Bass from Continuous");
    expect(document.activeElement).toBe(named("Connect Continuous"));
  });

  it("changes a strength by slider, and lets a typed value go past it", async () => {
    await act(async () => root.render(<Harness />));
    const name = "Level strength for Amount";
    slide(name, "ArrowRight");
    expect(control("slider", name).getAttribute("aria-valuenow")).toBe("51");
    const field = control("spinbutton", `${name} value`) as HTMLInputElement;
    const enter = (value: string) => {
      act(() => field.focus());
      type(field, value);
      act(() => field.blur());
    };
    enter("450");
    expect(control("slider", name).getAttribute("aria-valuenow")).toBe("450");
    enter("99999");
    expect(field.value).toBe("3000");
  });

  it("keeps the slider's reach while a strength past it is dragged back", async () => {
    await act(async () =>
      root.render(<Harness connections={[{ metric: "level", target: "amount", weight: 5 }]} />),
    );
    const name = "Level strength for Amount";
    slide(name, "ArrowLeft");
    expect(control("slider", name).getAttribute("aria-valuenow")).toBe("499");
    expect(control("slider", name).getAttribute("aria-valuemax")).toBe("500");
  });

  it("switches a sound off and on without losing its strength", async () => {
    await act(async () => root.render(<Harness />));
    click(named("Turn off Level for Amount"));
    expect(setting("Amount").textContent).toContain("4 to 4");
    expect(connected()).toContain("Remove Level from Amount");
    click(named("Turn on Level for Amount"));
    expect(setting("Amount").textContent).toContain("4 to 9");
  });

  it("normalizes one sound at a time", async () => {
    await act(async () => root.render(<Harness />));
    click([...container.querySelectorAll("button")].find((b) => b.textContent === "Bass")!);
    toggle("Normalize Bass");
    expect(control("switch", "Normalize Bass").getAttribute("aria-checked")).toBe("true");
  });

  it("suggests a mix in the chosen style and amount", async () => {
    await act(async () => root.render(<Harness connections={[]} />));
    click(button("Suggest a mix"));
    await choose("Style", "Chaotic");
    slide("Amount", "End");
    click(button("Create mix"));
    expect(connected().length).toBeGreaterThan(0);
  });

  it("explains an empty chain, and reports style and repeat changes", async () => {
    const onMode = vi.fn();
    const onRepeat = vi.fn();
    await act(async () =>
      root.render(
        <AudioMixer
          channel="screensaver"
          rangeOptions={[]}
          optionValues={{}}
          connections={[]}
          normalizedMetrics={[]}
          onNormalizedMetricsChange={vi.fn()}
          onConnectionsChange={vi.fn()}
          autoVizMode="flow"
          onAutoVizModeChange={onMode}
          autoVizOnChainChange={false}
          onAutoVizOnChainChange={onRepeat}
        />,
      ),
    );
    expect(container.textContent).toContain("Nothing in the chain");
    click(button("Suggest a mix"));
    expect((button("Create mix") as HTMLButtonElement).disabled).toBe(true);
    await choose("Style", "Punchy");
    toggle("Repeat when the chain changes");
    expect(onMode).toHaveBeenCalledWith("punchy");
    expect(onRepeat).toHaveBeenCalledWith(true);
  });

  it("names each filter once, tells repeats apart, and heads them only when there are several", async () => {
    const target = (entry: string, filter: string, optionName: string) => [
      `${entry}:${optionName}`,
      { optionName, targetLabel: `${filter} / ${optionName}`, range: [0, 200], step: 1 },
    ];
    const headings = () => [...container.querySelectorAll("h3")].map((node) => node.textContent);
    await act(async () =>
      root.render(
        <Harness
          options={[
            target("a", "1. Bloom", "blurRadius"),
            target("a", "1. Bloom", "threshold"),
            target("b", "2. Bloom", "blurRadius"),
          ]}
          connections={[]}
        />,
      ),
    );
    expect(headings()).toEqual(["1. Bloom", "2. Bloom"]);
    expect(container.textContent).toContain("Blur radius");
    await act(async () =>
      root.render(<Harness options={[target("a", "1. Bloom", "blurRadius")]} connections={[]} />),
    );
    expect(headings()).toEqual(["Blur radius"]);
  });
});

describe("SlideshowDetails", () => {
  const chain = [
    { id: "first", displayName: "First", enabled: true },
    { id: "second", displayName: "Second", enabled: false },
  ];
  const settings = [
    ["first:amount", { label: "Amount", targetLabel: "1. First / Amount" }],
    ["second:speed", { label: "Speed", targetLabel: "2. Second / Speed" }],
  ] as const;
  const show = (seconds: number | null, videoSeconds: number | null) =>
    act(async () =>
      root.render(
        <SlideshowDetails
          chain={chain}
          settings={[...settings]}
          lookSeconds={seconds}
          videoSeconds={videoSeconds}
          open
          onToggle={() => {}}
          idle={false}
        />,
      ),
    );

  it("counts down only to swaps that will happen, and marks filters that are off", async () => {
    notifyScreensaverChainSwap();
    await show(2, null);
    expect(container.textContent).toMatch(/Next look[12]\.\d s/);
    expect(container.textContent).not.toContain("Next video");
    expect(container.querySelector('[data-off="true"]')!.textContent).toBe("Second");

    notifyScreensaverVideoSwap();
    await show(null, 8);
    expect(container.textContent).not.toContain("Next look");
    expect(container.textContent).toMatch(/Next video[78]\.\d s/);
  });

  it("names the settings that sounds are moving, once it is listening", async () => {
    setGlobalAudioVizModulation("screensaver", {
      connections: [
        { metric: "beat", target: "first:amount", weight: 0.5 },
        { metric: "level", target: "second:speed", weight: 1, muted: true },
        { metric: "bass", target: "gone:amount", weight: 1 },
      ],
      normalizedMetrics: [],
    });
    const { getRuntime } = (
      window as unknown as {
        __audioVizDebug: { getRuntime: (channel: string) => { snapshot: AudioVizSnapshot } };
      }
    ).__audioVizDebug;
    const runtime = getRuntime("screensaver");
    const original = runtime.snapshot;
    try {
      await show(2, null);
      expect(container.textContent).not.toContain("Tempo");

      runtime.snapshot = {
        ...original,
        enabled: true,
        status: "live",
        detectedBpm: 120,
        rawMetrics: { ...original.rawMetrics, beat: 1 },
      };
      await act(async () => root.render(null));
      await show(2, null);
      expect(container.textContent).toContain("120 BPM");
      expect(container.textContent).toContain("Amount50%Beat, 1. First");
      expect(container.textContent).not.toContain("Speed");
      expect(container.textContent).not.toContain("gone");
    } finally {
      runtime.snapshot = original;
      await act(async () => setGlobalAudioVizModulation("screensaver", null));
    }
  });
});
