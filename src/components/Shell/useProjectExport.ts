import { plural, t } from "@src/i18n";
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
    const failed: string[] = [];
    const images: { name: string; blob: Blob }[] = [];
    const session = drawings.session();
    const isGone = () => drawings.session() !== session;
    try {
      for (const [index, { id, name }] of pictures.entries()) {
        if (stopRef.current || isGone()) break;
        for (let attempt = 0; attempt < 2; attempt++) {
          let opened = false;
          const replaced = () => isGone() || (opened && !drawings.isShown(id));
          try {
            const blob = await app.exporting.imageAfter(
              async () => {
                const result = await drawings.open(id);
                opened = result === true;
                return result;
              },
              () => stopRef.current || replaced(),
            );
            // Even another picture from this project can supersede us.
            if (replaced() || (!blob && !stopRef.current)) return say(GONE);
            if (blob) images.push({ name: nameFor(name, taken), blob });
            break;
          } catch (error) {
            if (replaced()) return say(GONE);
            if (stopRef.current) break;
            if (attempt === 1) {
              console.error("Could not export picture", name, error);
              failed.push(name);
            }
          }
        }
        setProgress({ done: index + 1, total: pictures.length });
      }
      if (isGone()) return say(GONE);
      if (openId && (await drawings.open(openId)) === null) return say(GONE);
      if (isGone()) return say(GONE);
      const note = failed.length
        ? t(". Could not export {failed}", { failed: failed.join(", ") })
        : "";
      if (images.length === 0) return say(t("Nothing was exported{note}", { note }));
      const zip = await zipImages(images);
      if (isGone()) return say(GONE);
      downloadBlob(zip, `${title ?? "project"}.zip`);
      const count =
        images.length < pictures.length
          ? t("{done} of {total} pictures", { done: images.length, total: pictures.length })
          : plural(images.length, "{count} picture", "{count} pictures");
      say(t("Exported {count}{note}", { count, note }));
    } catch (error) {
      console.error("Could not export the project:", error);
      say(t("The pictures could not be exported"));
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
