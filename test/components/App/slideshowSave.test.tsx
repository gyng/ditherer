import { act } from "react";
import { createRoot } from "react-dom/client";
import { it, vi, expect } from "vitest";
import { useAutosave } from "components/App/useAutosave";
import { useLocalFiles } from "components/Shell/useLocalFiles";
import { initialState } from "reducers/filters";
import { readProjectFile } from "utils/projectFile";

it("refuses a file during a slideshow restore, then writes the restored video even with no pending edits", async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(document.createElement("div"));
  const say = vi.fn();
  const pausedRef = { current: true };
  const slideshowRunsRef = { current: true };
  const video = (name: string) => {
    const element = document.createElement("video");
    Object.defineProperty(element, "currentSrc", { value: name });
    return element;
  };
  const props = {
    state: {
      ...initialState,
      inputImage: document.createElement("canvas"),
      video: video("other.mp4"),
    },
    actionsRef: { current: { exportState: () => JSON.stringify({ v: 2, chain: [] }) } },
    outputCanvasRef: { current: null },
    filename: "other.mp4",
    pausedRef,
    slideshowRunsRef,
    openingRef: { current: { turn: 1, busy: 0 } },
  };
  const written: Blob[] = [];
  const handle = {
    name: "akiyo.mp4.ditherer",
    getFile: async () => ({ lastModified: 1 }),
    createWritable: async () => ({
      write: async (blob: Blob) => written.push(blob),
      close: async () => {},
    }),
  };
  vi.stubGlobal("showSaveFilePicker", async () => handle);
  vi.stubGlobal("showOpenFilePicker", vi.fn());
  vi.stubGlobal("fetch", async (url: string) => ({
    blob: async () => new Blob([url], { type: "video/mp4" }),
  }));
  let drawings!: ReturnType<typeof useAutosave>;
  let files!: ReturnType<typeof useLocalFiles>;
  const Probe = () => {
    drawings = useAutosave(props as unknown as Parameters<typeof useAutosave>[0]);
    files = useLocalFiles({ drawings, open: vi.fn(), pickOtherwise: vi.fn(), say });
    return null;
  };
  vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    await act(async () => root.render(<Probe />));
    files.saveProject(false);
    expect(say).toHaveBeenLastCalledWith("End the slideshow first to save the project");
    slideshowRunsRef.current = false;
    files.saveProject(false);
    expect(say).toHaveBeenLastCalledWith("Something is still opening. Save again in a moment");
    // The Projects dialog can also request the file directly.
    await expect(drawings.projectFile()).rejects.toThrow(/opening/);
    expect(written).toEqual([]);
    props.state.video = video("akiyo.mp4");
    props.filename = "akiyo.mp4";
    pausedRef.current = false;
    await act(async () => root.render(<Probe />));
    await act(async () => {
      files.saveProject(false);
      await vi.waitFor(() => expect(say).toHaveBeenLastCalledWith("Saved to akiyo.mp4.ditherer"));
    });
    const kept = await readProjectFile(new File([written[0]], "akiyo.mp4.ditherer"));
    expect(kept.drawings[0].name).toBe("akiyo.mp4");
    expect(await kept.drawings[0].source.text()).toBe("akiyo.mp4");
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  }
});
