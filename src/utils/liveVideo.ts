/** Whether a video shows a shared screen, which has no length and cannot seek. */
export const isLiveVideo = (video: HTMLVideoElement | null | undefined): boolean =>
  Boolean(video?.srcObject);

/** Ends the sharing behind a video, so the browser stops showing that it is on. */
export const stopLiveVideo = (video: HTMLVideoElement) => {
  const stream = video.srcObject as MediaStream | null;
  for (const track of stream?.getTracks() ?? []) track.stop();
  video.srcObject = null;
};

export const canCaptureScreen = () => Boolean(navigator.mediaDevices?.getDisplayMedia);

const SURFACE_NAMES: Record<string, string> = {
  monitor: "Your screen",
  window: "A window",
  browser: "A tab",
};

/** Asks what to share. Resolves to null when the person closes the picker. */
export const captureScreen = async (): Promise<{ stream: MediaStream; name: string } | null> => {
  // Chrome would otherwise bring the shared window to the front.
  const Controller = (
    window as Window & {
      CaptureController?: new () => { setFocusBehavior?: (behavior: string) => void };
    }
  ).CaptureController;
  const controller = Controller ? new Controller() : undefined;
  try {
    controller?.setFocusBehavior?.("no-focus-change");
  } catch {
    /* an older draft of the API */
  }
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: { width: { max: 1920 }, height: { max: 1920 }, frameRate: { ideal: 30, max: 60 } },
      audio: true,
      ...(controller ? { controller } : {}),
      // This tab would show itself without end.
      selfBrowserSurface: "exclude",
      systemAudio: "include",
    } as DisplayMediaStreamOptions);
  } catch (error) {
    if (!(error instanceof DOMException) || error.name !== "NotAllowedError") throw error;
    if (!/system/i.test(error.message)) return null;
    throw new Error("Allow screen recording for this browser in your system's privacy settings.");
  }
  const surface = stream.getVideoTracks()[0]?.getSettings().displaySurface;
  return { stream, name: SURFACE_NAMES[surface ?? ""] ?? "Shared screen" };
};
