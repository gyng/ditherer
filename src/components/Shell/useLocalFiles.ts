import { t } from "@src/i18n";
import { useCallback, useEffect, useRef, useState } from "react";
import { downloadBlob } from "components/SaveAs/helpers";
import {
  canUseLocalFiles,
  forgetFile,
  forgetFiles,
  listRecentFiles,
  mayUse,
  pickLocalFile,
  pickProjectTarget,
  rememberFile,
  writeLocalFile,
  type LocalFile,
  type RecentFile,
} from "utils/localFiles";
import { fileNameOf } from "utils/projectFile";
import type { ShellApp } from "./types";

type Options = {
  drawings: ShellApp["media"]["drawings"];
  open: (file: File, handle: LocalFile | null) => void;
  /** Opens the file input, for browsers without handles. */
  pickOtherwise: () => void;
  say: (message: string) => void;
};

const ONLY_FRAME = "Saved with this frame only, as the video cannot be part of it";

/** Opens files of this device, lists the last ones, and saves projects back to theirs. */
export const useLocalFiles = ({ drawings, open, pickOtherwise, say }: Options) => {
  const [recent, setRecent] = useState<RecentFile[]>([]);
  const refresh = useCallback(() => void listRecentFiles().then(setRecent), []);
  useEffect(refresh, [refresh]);
  const savingRef = useRef(false);

  const remember = (handle: LocalFile) =>
    void rememberFile(handle).then(refresh, (error: unknown) =>
      console.warn("Could not list the file:", error),
    );
  const openHandle = async (handle: LocalFile) => {
    open(await handle.getFile(), handle);
    remember(handle);
  };

  const pick = () => {
    if (!canUseLocalFiles()) return pickOtherwise();
    pickLocalFile()
      .then((handle) => handle && openHandle(handle))
      .catch((error: unknown) => {
        // Such as in a frame of another page.
        console.warn("Could not ask for a file:", error);
        pickOtherwise();
      });
  };

  const openRecent = async ({ id, name, handle }: RecentFile) => {
    try {
      if (!(await mayUse(handle, "read")))
        return say(t("Without permission {name} cannot be opened", { name }));
      await openHandle(handle);
    } catch (error) {
      if (error instanceof DOMException && error.name === "NotFoundError") {
        await forgetFile(id).catch(() => {});
        refresh();
        say(t("{name} is no longer there", { name }));
        return;
      }
      console.warn("Could not open the file again:", error);
      say(t("{name} could not be opened", { name }));
    }
  };

  /** To the file it came from, or with `another` to one that is chosen. */
  const saveProject = async (another: boolean) => {
    if (savingRef.current) return;
    savingRef.current = true;
    const failed = t("The project could not be saved to a file");
    const session = drawings.session();
    /** Questions and large files take time, in which people can go on to something else. */
    const isGone = () => {
      if (drawings.isPaused()) say(t("End the slideshow first to save the project"));
      else if (drawings.session() !== session || drawings.isOpening())
        say(t("Something else was opened, so the project was not saved to its file"));
      else return false;
      return true;
    };
    const isBusy = !drawings.isPaused() && drawings.isOpening();
    if (isBusy) say(t("Something is still opening. Save again in a moment"));
    if (isBusy || isGone()) {
      savingRef.current = false;
      return;
    }
    try {
      const linked = another ? null : drawings.linkedFile();
      let expectedModified: number | undefined;
      const conflict = (name: string) =>
        say(t("{name} was changed elsewhere. Use “Save project as” to keep both", { name }));
      if (linked) {
        if (!(await mayUse(linked.handle, "readwrite")))
          return say(t("Without permission {name} cannot be saved", { name: linked.handle.name }));
        const there = await linked.handle.getFile().catch((error: unknown) => {
          // It is made again where it was.
          if (error instanceof DOMException && error.name === "NotFoundError") return null;
          throw error;
        });
        if (there && there.lastModified !== linked.modified) return conflict(there.name);
        expectedModified = there?.lastModified;
      }
      const name = fileNameOf(drawings.title ?? drawings.nameNow());
      const target = linked?.handle ?? (canUseLocalFiles() ? await pickProjectTarget(name) : null);
      if (!target && canUseLocalFiles()) return;
      if (isGone()) return;
      if (!target) {
        const { file, title, isFrame } = await drawings.projectFile();
        downloadBlob(file, fileNameOf(title));
        if (isFrame) say(ONLY_FRAME);
        return;
      }
      const { file, key, isFrame } = await drawings.projectFile();
      if (isGone()) return;
      if (!(await writeLocalFile(target, file, expectedModified))) return conflict(target.name);
      const { lastModified } = await target.getFile();
      drawings.linkFile({ handle: target, modified: lastModified }, key, session);
      remember(target);
      say(
        isFrame
          ? t("{ONLY_FRAME}, in {name}", { ONLY_FRAME, name: target.name })
          : t("Saved to {name}", { name: target.name }),
      );
    } catch (error) {
      console.warn("Could not save the project:", error);
      say(failed);
    } finally {
      savingRef.current = false;
    }
  };

  return {
    recent,
    pick,
    openRecent: (file: RecentFile) => void openRecent(file),
    remember,
    clear: () => void forgetFiles().then(refresh, refresh),
    saveProject: (another: boolean) => void saveProject(another),
  };
};
export type LocalFiles = ReturnType<typeof useLocalFiles>;
