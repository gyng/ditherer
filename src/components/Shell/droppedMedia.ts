import { assertProject } from "context/shareStateTypes";
import type { LocalFile } from "utils/localFiles";
import { isProjectFile } from "utils/projectFile";

/** What can be opened from a drag: a file, or a picture or link from another page. */
export type Dropped = { file: File; handle?: LocalFile | null } | { url: string };

const isJson = ({ name, type }: File) => type === "application/json" || /\.json$/i.test(name);
const opens = (file: File) =>
  /^(image|video)\//.test(file.type) || isJson(file) || isProjectFile(file);

/** Whether to take a drag, before the browser lets its content be read. */
export const canDrop = ({ types }: DataTransfer) =>
  types.includes("Files") || types.includes("text/uri-list");

/** Read it during the drop itself, as the browser empties it right after. */
export const readDrop = (transfer: DataTransfer): Dropped | null => {
  const files = [...transfer.files];
  const file = files.find(opens) ?? files[0];
  if (file) return { file };
  // A picture that is a link gives the link here, and itself only as HTML.
  const html = transfer.getData("text/html");
  const picture = html
    ? new DOMParser().parseFromString(html, "text/html").querySelector("img")?.getAttribute("src")
    : null;
  const listed = transfer
    .getData("text/uri-list")
    .split(/\r?\n/)
    .find((line) => line && !line.startsWith("#"));
  const url = [picture, listed].find((one) => one && /^(https?|data|blob):/i.test(one));
  return url ? { url } : null;
};

/** Fetches a picture or video from another page, which that page's server may refuse. */
const fetchMedia = async (url: string) => {
  const response = await fetch(url, { credentials: "omit", referrerPolicy: "no-referrer" });
  const blob = await response.blob();
  if (!response.ok || !/^(image|video)\//.test(blob.type)) throw new Error("Not a picture");
  const name = /^https?:/i.test(url) ? new URL(url).pathname.split("/").pop() : "";
  return new File([blob], name ? decodeURIComponent(name) : "Dropped picture", { type: blob.type });
};

type Handlers = {
  loadFile: (file: File) => void;
  importState: (json: string) => void;
  openProject: (file: File, handle: LocalFile | null) => Promise<string | null>;
  say: (message: string) => void;
};

export const openDropped = async (
  dropped: Dropped,
  { loadFile, importState, openProject, say }: Handlers,
) => {
  if ("url" in dropped) {
    try {
      loadFile(await fetchMedia(dropped.url));
    } catch {
      say("Could not open that from its page. Save it, then drop the file");
    }
    return;
  }
  if (isProjectFile(dropped.file)) {
    try {
      const message = await openProject(dropped.file, dropped.handle ?? null);
      if (message) say(message);
    } catch (cause) {
      console.warn("Could not open the project:", cause);
      say(cause instanceof Error ? cause.message : "That project could not be opened");
    }
    return;
  }
  if (!isJson(dropped.file)) {
    loadFile(dropped.file);
    return;
  }
  try {
    const json = await dropped.file.text();
    assertProject(json);
    importState(json);
    say("Project opened");
  } catch (cause) {
    const known = cause instanceof Error && cause.message.startsWith("It has no filters");
    say(
      known
        ? "That project has no filters that this version knows"
        : "That file is not a Ditherer project",
    );
  }
};
