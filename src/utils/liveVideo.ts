/** Whether a video shows a shared screen or a camera, which has no length and cannot seek. */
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

export const canUseCamera = () => Boolean(navigator.mediaDevices?.getUserMedia);

export type Facing = "user" | "environment";
export type Camera = {
  stream: MediaStream;
  facing: Facing;
  deviceId: string | undefined;
  knowsFacing: boolean;
  name: string;
};

const REFUSED: Record<string, string> = {
  NotAllowedError: "Allow the camera for this page in your browser to use it.",
  NotFoundError: "No camera was found.",
  NotReadableError: "Another app is using the camera.",
};

/** Without sound, which would come back out of the speakers. The mixer can listen by itself. */
export const openCamera = async (which: Facing | { deviceId: string }): Promise<Camera> => {
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        // Where it looks is only a wish, so that a computer with one camera has it as well.
        ...(typeof which === "string"
          ? { facingMode: which }
          : { deviceId: { exact: which.deviceId } }),
        width: { ideal: 1280 },
        height: { ideal: 720 },
        frameRate: { ideal: 30 },
      },
    });
  } catch (error) {
    const known = error instanceof DOMException ? REFUSED[error.name] : undefined;
    throw known ? new Error(known) : error;
  }
  const { facingMode: got, deviceId } = stream.getVideoTracks()[0]?.getSettings() ?? {};
  const knowsFacing = got === "environment" || got === "user";
  return {
    stream,
    // Those of computers do not say, and look at people.
    facing: got === "environment" ? "environment" : "user",
    deviceId,
    knowsFacing,
    name: "Camera",
  };
};

/** The one after this, for cameras that do not say where they look. */
export const nextCamera = async (deviceId: string | undefined) => {
  const devices = (await navigator.mediaDevices.enumerateDevices?.()) ?? [];
  const ids = devices.flatMap((one) =>
    one.kind === "videoinput" && one.deviceId ? one.deviceId : [],
  );
  const next = ids[(ids.indexOf(deviceId ?? "") + 1) % ids.length];
  return next ? { deviceId: next } : null;
};

/** Whether there is another to change to. The browser tells once one may be used. */
export const hasMoreCameras = async () => {
  const devices = (await navigator.mediaDevices.enumerateDevices?.()) ?? [];
  return devices.filter(({ kind }) => kind === "videoinput").length > 1;
};
