import { useEffect, useRef } from "react";
import type { LocalFile } from "utils/localFiles";

type LaunchParams = { files?: LocalFile[] };
type Launched = { file: File; handle: LocalFile | null };
type LaunchQueue = { setConsumer: (consumer: (params: LaunchParams) => void) => void };

/** What another app shared with this one. See `takeShared` in serviceWorker.js. */
const readShared = async () => {
  if (!("caches" in window) || !(await caches.has("ditherer-shared"))) return null;
  const cache = await caches.open("ditherer-shared");
  const [key] = await cache.keys();
  const response = key && (await cache.match(key));
  await caches.delete("ditherer-shared");
  if (!response) return null;
  const name = decodeURIComponent(response.headers.get("X-Name") ?? "") || "Shared";
  return new File([await response.blob()], name, {
    type: response.headers.get("Content-Type") ?? "",
  });
};

/** Opens files that the installed app was started with, or that were shared with it. */
export const useLaunchedFiles = (isReady: boolean, open: (files: Launched[]) => void) => {
  const openRef = useRef(open);
  openRef.current = open;
  useEffect(() => {
    // The first picture would come after it, and take its place.
    if (!isReady) return;
    void readShared().then(
      (file) => file && openRef.current([{ file, handle: null }]),
      (error: unknown) => console.warn("Could not read what was shared:", error),
    );
    const { launchQueue } = window as { launchQueue?: LaunchQueue };
    launchQueue?.setConsumer(({ files = [] }) => {
      if (files.length === 0) return;
      Promise.all(files.map(async (handle) => ({ file: await handle.getFile(), handle }))).then(
        (launched) => openRef.current(launched),
        (error: unknown) => console.warn("Could not read what was opened:", error),
      );
    });
  }, [isReady]);
};
