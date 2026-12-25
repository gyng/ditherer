import { useRef, useState } from "react";
import { zipImages } from "components/SaveAs/export/exportArtifacts";
import { downloadBlob } from "components/SaveAs/helpers";
import { markFinished, useStayAwake } from "@src/pwa/attention";
import type { ShellApp } from "./types";

/** "photo.jpg" as "photo.png", and as "photo-2.png" if there is one already. */
const nameFor = (file: string, taken: Set<string>) => {
  const base = file.replace(/\.[^.]+$/, "").replace(/[\\/]+/g, " ") || "picture";
  let name = `${base}.png`;
  for (let copy = 2; taken.has(name.toLowerCase()); copy += 1) name = `${base}-${copy}.png`;
  taken.add(name.toLowerCase());
  return name;
};

const GONE = "Something else was opened, so nothing was exported";

/** Saves every picture of the open project with its own filters, by opening one after another. */
export const useProjectExport = (app: ShellApp, say: (message: string) => void) => {
  const { drawings } = app.media;
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const stopRef = useRef(false);
  useStayAwake(progress !== null);
  const start = async () => {
    const { pictures, openId, title } = drawings;
    if (progress || pictures.length === 0) return;
    stopRef.current = false;
    setProgress({ done: 0, total: pictures.length });
    const taken = new Set<string>();
    const images: { name: string; blob: Blob }[] = [];
    const session = drawings.session();
    const isGone = () => drawings.session() !== session;
    try {
      for (const [index, { id, name }] of pictures.entries()) {
        if (stopRef.current || isGone()) break;
        const blob = await app.exporting
          .imageAfter(async () => (await drawings.open(id)) === true)
          .catch(() => null);
        // Files can still be dropped on the page, and the picture must be the one of the name.
        if (isGone() || (blob && !drawings.isShown(id))) return say(GONE);
        if (blob) images.push({ name: nameFor(name, taken), blob });
        setProgress({ done: index + 1, total: pictures.length });
      }
      if (isGone()) return say(GONE);
      if (openId) await drawings.open(openId);
      if (images.length === 0) return say("Nothing was exported");
      downloadBlob(await zipImages(images), `${title ?? "project"}.zip`);
      const missing = pictures.length - images.length;
      say(
        missing > 0
          ? `Exported ${images.length} of ${pictures.length} pictures`
          : `Exported ${images.length === 1 ? "1 picture" : `${images.length} pictures`}`,
      );
    } catch (error) {
      console.error("Could not export the project:", error);
      say("The pictures could not be exported");
    } finally {
      setProgress(null);
      markFinished();
    }
  };
  return {
    progress,
    start: () => void start(),
    stop: () => {
      stopRef.current = true;
    },
  };
};
export type ProjectExport = ReturnType<typeof useProjectExport>;
