/** Later than the end of any video, which makes a browser look for that end. */
const FAR_SEC = 1e7;
const LONGEST_WAIT_MS = 20_000;

const isLength = (seconds: number) => Number.isFinite(seconds) && seconds > 0;

/**
 * The length of a video in seconds. Recorded files often do not state it, and a browser
 * then calls it infinite until it has read to the end, so a copy is sent there.
 */
export const findVideoLength = async (
  video: HTMLVideoElement,
  createHiddenExportVideo: (video: HTMLVideoElement) => Promise<HTMLVideoElement>,
) => {
  if (isLength(video.duration)) return video.duration;
  const copy = await createHiddenExportVideo(video);
  try {
    if (!isLength(copy.duration)) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, LONGEST_WAIT_MS);
        const check = () => {
          if (!isLength(copy.duration)) return;
          clearTimeout(timer);
          resolve();
        };
        copy.addEventListener("durationchange", check);
        copy.addEventListener("seeked", check);
        copy.currentTime = FAR_SEC;
      });
    }
    if (!isLength(copy.duration)) throw new Error("The length of this video could not be found.");
    return copy.duration;
  } finally {
    copy.removeAttribute("src");
    copy.load();
  }
};
