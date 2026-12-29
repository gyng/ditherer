import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ExportDialog } from "components/SaveAs/ui/ExportDialog";
import { installDomStubs } from "../../ui/domStubs";
import { choose, control, queryControl, slide, toggle } from "../uiDrivers";

vi.mock("components/SaveAs/helpers", async (importOriginal) => {
  const original = await importOriginal<typeof import("components/SaveAs/helpers")>();
  return { ...original, canWriteClipboard: () => true };
});

type Overrides = Record<string, unknown>;

const image = {
  format: "png",
  quality: 0.9,
  resolution: "1",
  customMultiplier: 2,
  canvasWidth: 100,
  canvasHeight: 50,
  exportWidth: 100,
  exportHeight: 50,
  largeExport: false,
  canvasReady: true,
  copySuccess: false,
};

const recording = {
  hasSourceVideo: true,
  sourceDuration: 20,
  sourceTime: 5,
  exporting: false,
  stopping: false,
  capturing: false,
  copySuccess: false,
  recordingTime: 65,
  videoLoopMode: "offline",
  includeVideoAudio: true,
  reliableVideoSupport: { supported: true, audio: true },
  recordingFormats: [{ label: "WebM" }, { label: "MP4" }],
  activeRecFormatLabel: "WebM",
  autoRecordFps: true,
  recordFps: 30,
  autoBitrate: true,
  bitrate: 2.5,
  reliableScope: "range",
  reliableRangeStart: 1,
  reliableRangeEnd: 10,
  videoDuration: 20,
  recordedUrl: null,
  recordedBlob: null,
  progress: null,
  progressValue: null,
  videoPreviewRef: { current: null },
};

const frames = {
  hasSourceVideo: true,
  exporting: false,
  stopping: false,
  copySuccess: false,
  videoFormat: "gif",
  frames: 12,
  loopAutoFps: true,
  gifFps: 10,
  contactColumns: 4,
  videoDuration: 8,
  loopExportScope: "loop",
  loopRangeStart: 1,
  loopRangeEnd: 7,
  result: null,
  resultUrl: null,
  progress: null,
  progressValue: null,
};

let container: HTMLDivElement;
let root: Root;
let callbacks: Record<string, ReturnType<typeof vi.fn>>;

const render = (tab: "image" | "video", videoFormat: string, overrides: Overrides, busy = false) =>
  act(() =>
    root.render(
      <ExportDialog
        activeTab={tab}
        onTabChange={vi.fn()}
        showVideoTab
        busy={busy}
        onClose={vi.fn()}
        image={{ ...image, ...handlers(IMAGE_HANDLERS), ...overrides } as never}
        video={
          {
            videoFormat,
            ...handlers(["onSetVideoFormat", "setResolution", "setCustomMultiplier"]),
            videoFormats: ["recording", "gif", "apng", "sequence", "contact"],
            previewRef: { current: null },
            size: "640 × 480",
            canResize: true,
            largeExport: false,
            heavyGif: false,
            resolution: "1",
            customMultiplier: 2,
            recordingPanel: { ...recording, ...handlers(RECORDING_HANDLERS), ...overrides },
            frameExportPanel: { ...frames, ...handlers(FRAME_HANDLERS), ...overrides },
          } as never
        }
      />,
    ),
  );

const handlers = (names: string[]) =>
  Object.fromEntries(names.map((name) => [name, (callbacks[name] ??= vi.fn())]));

const IMAGE_HANDLERS = [
  "setProfile",
  "setFormat",
  "setQuality",
  "setResolution",
  "setCustomMultiplier",
  "onSave",
  "onCopy",
];
const RECORDING_HANDLERS = [
  "onSetVideoLoopMode",
  "onSetIncludeVideoAudio",
  "onSetSelectedRecFormat",
  "onSetAutoRecordFps",
  "onSetRecordFps",
  "onSetAutoBitrate",
  "onSetBitrate",
  "onSetReliableScope",
  "onSetReliableRangeStart",
  "onSetReliableRangeEnd",
  "onRecord",
  "onRecordLoop",
  "onSaveVideo",
  "onCopyVideo",
];
const FRAME_HANDLERS = [
  "onSetFrames",
  "onSetLoopAutoFps",
  "onSetGifFps",
  "onSetContactColumns",
  "onSetLoopExportScope",
  "onSetLoopRangeStart",
  "onSetLoopRangeEnd",
  "onAbortExport",
  "onVideoExport",
  "onSaveFrames",
  "onCopyFrames",
];

const text = () => document.querySelector('[role="dialog"]')!.textContent;
const button = (label: string) =>
  Array.from(document.querySelectorAll("button")).find((entry) => entry.textContent === label);
const click = (label: string) => {
  expect(button(label), label).toBeDefined();
  act(() => button(label)!.click());
};

const openAdvanced = () => click("Advanced settings");

beforeAll(installDomStubs);

beforeEach(() => {
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  callbacks = {};
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

/** Picks one of the choices that are all in sight. */
const pick = (label: string) =>
  act(() => {
    const option = [...document.querySelectorAll("label")].find(
      (element) => element.textContent === label,
    );
    option!.querySelector<HTMLInputElement>('input[type="radio"]')!.click();
  });

describe("Image export", () => {
  const renderImage = (overrides: Overrides = {}) => render("image", "recording", overrides);

  it("routes format, resolution, save and copy", async () => {
    renderImage();
    expect(text()).toContain("100 × 50");
    pick("Display P3");
    expect(callbacks.setProfile).toHaveBeenCalledWith("display-p3");
    pick("JPEG");
    expect(callbacks.setFormat).toHaveBeenCalledWith("jpeg");
    pick("2x");
    expect(callbacks.setResolution).toHaveBeenCalledWith("2");
    click("Save");
    click("Copy");
    expect(callbacks.onSave).toHaveBeenCalledOnce();
    expect(callbacks.onCopy).toHaveBeenCalledOnce();
  });

  it("offers quality for lossy formats and keeps the multiplier between 1 and 8", () => {
    renderImage({ format: "jpeg", resolution: "custom", largeExport: true, copySuccess: true });
    expect(text()).toContain("large image");
    expect(button("Copied")).toBeDefined();
    slide("Quality", "ArrowLeft");
    expect(callbacks.setQuality).toHaveBeenCalledWith(0.89);

    const multiplier = control("spinbutton", "Custom resolution multiplier") as HTMLInputElement;
    const type = (value: string) =>
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
          multiplier,
          value,
        );
        multiplier.dispatchEvent(new Event("input", { bubbles: true }));
      });
    type("99");
    expect(callbacks.setCustomMultiplier).toHaveBeenLastCalledWith(8);
    type("");
    expect(callbacks.setCustomMultiplier).toHaveBeenLastCalledWith(1);
  });

  it("cannot save before there is an image", () => {
    renderImage({ canvasReady: false });
    expect(button("Save")!.disabled).toBe(true);
    expect(button("Copy")!.disabled).toBe(true);
  });
});

describe("Frame export", () => {
  it("keeps frame rate and range under Advanced settings, and renders", async () => {
    render("video", "gif", { loopAutoFps: false, loopExportScope: "range" });
    expect(text()).toContain("640 × 480, 10 fps, 1.00 s to 7.00 s");
    expect(queryControl("slider", "Frame rate")).toBeNull();
    openAdvanced();
    toggle("Match source frame rate");
    expect(callbacks.onSetLoopAutoFps).toHaveBeenCalledWith(true);
    slide("Frame rate", "ArrowRight");
    expect(callbacks.onSetGifFps).toHaveBeenCalledWith(11);
    slide("Start", "End");
    expect(callbacks.onSetLoopRangeStart).toHaveBeenCalledWith(6.99);
    slide("End", "Home");
    expect(callbacks.onSetLoopRangeEnd).toHaveBeenCalledWith(1.01);
    await choose("Range", "Whole video");
    expect(callbacks.onSetLoopExportScope).toHaveBeenCalledWith("loop");
    click("Render");
    expect(callbacks.onVideoExport).toHaveBeenCalledOnce();
  });

  it("reports progress and stops an export", () => {
    render("video", "gif", { exporting: true, progress: "Encoding", progressValue: 0.4 }, true);
    expect(text()).toContain("Encoding");
    expect(document.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow")).toBe(
      "40",
    );
    expect(document.querySelector<HTMLButtonElement>('[aria-label="Close"]')!.disabled).toBe(true);
    click("Stop");
    expect(callbacks.onAbortExport).toHaveBeenCalledOnce();
  });

  it("previews, saves and copies each kind of result", () => {
    render("video", "gif", {});
    expect(button("Save")).toBeUndefined();
    const result = (format: string) => ({
      result: { format, blob: new Blob([format]), note: null },
      resultUrl: `blob:${format}`,
    });
    render("video", "gif", { ...result("gif"), progress: "GIF ready, 12 frames." });
    expect(document.querySelector<HTMLImageElement>('img[alt="GIF export preview"]')?.src).toBe(
      "blob:gif",
    );
    expect(text()).toContain("12 frames");
    click("Save");
    click("Copy");
    expect(callbacks.onSaveFrames).toHaveBeenCalledOnce();
    expect(callbacks.onCopyFrames).toHaveBeenCalledOnce();

    // A ZIP has no picture, so the last frame stays.
    render("video", "sequence", result("sequence"));
    expect(document.querySelector('[aria-label="Current frame"]')).toHaveProperty("hidden", false);
    expect(button("Save")).toBeDefined();

    render("video", "contact", result("contact"));
    expect(document.querySelector('img[alt="Contact sheet export preview"]')).not.toBeNull();
    slide("Frames", "ArrowRight");
    slide("Columns", "ArrowLeft");
    expect(callbacks.onSetFrames).toHaveBeenCalledWith(13);
    expect(callbacks.onSetContactColumns).toHaveBeenCalledWith(3);
  });

  it("shows each frame while it exports", () => {
    render("video", "gif", { exporting: true, progress: "Frame 3" }, true);
    expect(document.querySelector('canvas[aria-label="Frame being exported"]')).toHaveProperty(
      "hidden",
      false,
    );
  });
});

describe("Recording", () => {
  const renderRecording = (overrides: Overrides = {}) => render("video", "recording", overrides);

  it("edits every setting", async () => {
    renderRecording({ autoBitrate: false, autoRecordFps: false });
    openAdvanced();
    await choose("Capture", "Realtime");
    expect(callbacks.onSetVideoLoopMode).toHaveBeenCalledWith("realtime");
    toggle("Source audio");
    expect(callbacks.onSetIncludeVideoAudio).toHaveBeenCalledWith(false);
    toggle("Match source frame rate");
    expect(callbacks.onSetAutoRecordFps).toHaveBeenCalledWith(true);
    slide("Frame rate", "ArrowRight");
    expect(callbacks.onSetRecordFps).toHaveBeenCalledWith(31);
    pick("2x");
    expect(callbacks.setResolution).toHaveBeenCalledWith("2");
    toggle("Automatic bitrate");
    expect(callbacks.onSetAutoBitrate).toHaveBeenCalledWith(true);
    slide("Bitrate", "ArrowRight");
    expect(callbacks.onSetBitrate).toHaveBeenCalledWith(3);
    slide("Start", "End");
    expect(callbacks.onSetReliableRangeStart).toHaveBeenCalledWith(9.99);
    slide("End", "Home");
    expect(callbacks.onSetReliableRangeEnd).toHaveBeenCalledWith(1.01);
    await choose("Range", "Whole video");
    expect(callbacks.onSetReliableScope).toHaveBeenCalledWith("loop");
    pick("Contact sheet");
    expect(callbacks.onSetVideoFormat).toHaveBeenCalledWith("contact");
  });

  it("explains unsupported encoding and unverified audio", () => {
    renderRecording({
      reliableVideoSupport: { supported: false, reason: "Codec unavailable", audio: false },
    });
    expect(text()).toContain("Codec unavailable");
    expect(button("Render")!.disabled).toBe(true);
    renderRecording({ reliableVideoSupport: { supported: true, audio: false } });
    expect(text()).toContain("will be silent");
    expect(button("Render")!.disabled).toBe(false);
  });

  it("records in real time, shows source time, and stops", () => {
    renderRecording({ videoLoopMode: "realtime", autoRecordFps: false });
    expect(text()).toContain("as it plays");
    openAdvanced();
    slide("Frame rate", "ArrowLeft");
    expect(callbacks.onSetRecordFps).toHaveBeenCalledWith(29);
    click("Record one loop");
    expect(callbacks.onRecordLoop).toHaveBeenCalledOnce();
    click("Record");
    expect(callbacks.onRecord).toHaveBeenCalledOnce();

    render("video", "recording", { videoLoopMode: "realtime", capturing: true }, true);
    expect(text()).toContain("Recording 01:05");
    expect(text()).toContain("Source 00:05 / 00:20");
    expect(document.querySelector("video")).not.toBeNull();
    click("Stop");
    expect(callbacks.onRecord).toHaveBeenCalledTimes(2);
  });

  it("renders offline, then saves and copies the result", () => {
    renderRecording({ recordedBlob: new Blob(["video"]), recordedUrl: "blob:recording" });
    click("Render");
    click("Save");
    click("Copy");
    expect(callbacks.onRecordLoop).toHaveBeenCalledOnce();
    expect(callbacks.onSaveVideo).toHaveBeenCalledOnce();
    expect(callbacks.onCopyVideo).toHaveBeenCalledOnce();
  });
});
