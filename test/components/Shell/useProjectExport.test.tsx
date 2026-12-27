import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { useProjectExport, type ProjectExport } from "components/Shell/useProjectExport";
import type { ShellApp } from "components/Shell/types";
import { zipImages } from "components/SaveAs/export/exportArtifacts";
import { downloadBlob } from "components/SaveAs/helpers";

vi.mock("components/SaveAs/export/exportArtifacts", () => ({
  zipImages: vi.fn(async () => new Blob()),
}));
vi.mock("components/SaveAs/helpers", () => ({ downloadBlob: vi.fn() }));
vi.mock("@src/pwa/attention", () => ({ markFinished: vi.fn(), useStayAwake: vi.fn() }));

async function run(outcome: "retry" | "replaced" | "stop") {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  vi.clearAllMocks();
  const root = createRoot(document.createElement("div"));
  const say = vi.fn();
  const pictures = ["one", "two", "three"].map((id) => ({ id, name: id + ".jpg" }));
  let shown = "three";
  const open = vi.fn(async (id: string) => {
    shown = id;
    return true;
  });
  let first = true;
  let exporter: ProjectExport;
  const app = {
    media: {
      drawings: {
        pictures,
        openId: shown,
        open,
        isShown: (id: string) => shown === id,
        session: () => 1,
      },
    },
    exporting: {
      imageAfter: async (load: () => Promise<boolean>, cancelled: () => boolean) => {
        await load();
        if (shown === "two") {
          if (outcome === "replaced") {
            shown = "elsewhere";
            return null;
          }
          if (outcome === "stop") {
            exporter.stop();
            return cancelled() ? null : new Blob();
          }
          throw new Error("no picture");
        }
        if (outcome === "retry" && first) {
          first = false;
          throw new Error("lost render");
        }
        return new Blob([shown]);
      },
    },
  } as unknown as ShellApp;
  const Probe = () => {
    exporter = useProjectExport(app, say);
    return null;
  };
  try {
    act(() => root.render(<Probe />));
    await act(async () => {
      exporter.start();
    });
    return { say, open, shown };
  } finally {
    act(() => root.unmount());
  }
}

it("reopens on failure and names any pictures still missing from the ZIP", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const { say, open, shown } = await run("retry").finally(() => log.mockRestore());
  expect(open.mock.calls.filter(([id]) => id === "one")).toHaveLength(2);
  expect(open.mock.calls.filter(([id]) => id === "two")).toHaveLength(2);
  expect(vi.mocked(zipImages).mock.calls[0][0].map((image) => image.name)).toEqual([
    "one.png",
    "three.png",
  ]);
  expect(say).toHaveBeenCalledWith(expect.stringMatching(/2 of 3 pictures.*two.jpg/));
  expect(shown).toBe("three");
});

it("never retries over another picture or downloads after a superseding open", async () => {
  const { say, shown } = await run("replaced");
  expect(shown).toBe("elsewhere");
  expect(say).toHaveBeenCalledWith(expect.stringMatching(/Something else was opened/));
  expect(downloadBlob).not.toHaveBeenCalled();
});

it("Stop keeps completed pictures and restores the original selection", async () => {
  const { shown, say } = await run("stop");
  expect(shown).toBe("three");
  expect(vi.mocked(zipImages).mock.calls[0][0]).toHaveLength(1);
  expect(say).toHaveBeenCalledWith("Exported 1 of 3 pictures");
});
