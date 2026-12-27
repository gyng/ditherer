export const triggerDownload = (blob: Blob, filename: string) => {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
};

export const blobToDataUrl = (blob: Blob, signal?: AbortSignal): Promise<string> =>
  new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const reader = new FileReader();
    const abort = () => reader.abort();
    signal?.addEventListener("abort", abort, { once: true });
    reader.onloadend = () => signal?.removeEventListener("abort", abort);
    reader.onabort = () => reject(signal?.reason);
    reader.onerror = () => reject(new Error("Failed to read blob"));
    reader.onload = () => resolve(String(reader.result || ""));
    reader.readAsDataURL(blob);
  });

export const dataUrlToFile = (dataUrl: string, filename: string, mimeType?: string): File => {
  const match = dataUrl.match(/^data:([^;,]+)?(?:;base64)?,(.*)$/);
  if (!match) throw new Error("Invalid dataUrl");
  const detectedMime = match[1] || mimeType || "application/octet-stream";
  const payload = match[2] || "";
  const binary = atob(payload);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new File([bytes], filename, { type: mimeType || detectedMime });
};

export const pickRecorderMimeType = (requested?: string) => {
  const candidates = [
    requested,
    "video/webm;codecs=vp9",
    "video/webm;codecs=vp8",
    "video/webm",
  ].filter(Boolean) as string[];
  return candidates.find((m) => MediaRecorder.isTypeSupported(m)) || "video/webm";
};

export const recordCanvas = async (
  canvas: HTMLCanvasElement,
  durationSeconds: number,
  fps: number,
  mimeType?: string,
  signal?: AbortSignal,
): Promise<Blob> => {
  signal?.throwIfAborted();
  let abort: (() => void) | undefined;
  const stream = canvas.captureStream(Math.max(1, fps));
  let pulses: number | undefined;
  let timeout: number | undefined;
  let frame: number | undefined;
  try {
    const chosenMime = pickRecorderMimeType(mimeType);
    const recorder = new MediaRecorder(stream, { mimeType: chosenMime });
    const chunks: BlobPart[] = [];
    const videoTrack = stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack | undefined;
    const pulseFrame = () => {
      try {
        const context = canvas.getContext("2d", { willReadFrequently: true });
        if (context && canvas.width > 0 && canvas.height > 0) {
          const pixel = context.getImageData(0, 0, 1, 1);
          context.putImageData(pixel, 0, 0);
        }
      } catch {
        // A tainted canvas can still be captured even when pixel reads are blocked.
      }
      videoTrack?.requestFrame?.();
    };

    await new Promise<void>((resolve, reject) => {
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };
      recorder.onerror = () => reject(new Error("MediaRecorder failed"));
      recorder.onstop = () => resolve();
      abort = () => {
        reject(signal?.reason);
        if (recorder.state !== "inactive") recorder.stop();
      };
      signal?.addEventListener("abort", abort, { once: true });
      recorder.start(100);
      pulseFrame();
      // A still picture sends no frames of its own, and one can come before the encoder is ready.
      pulses = window.setInterval(pulseFrame, 1000 / Math.max(1, fps));
      timeout = window.setTimeout(
        () => {
          window.clearInterval(pulses);
          pulseFrame();
          frame = requestAnimationFrame(() => {
            if (recorder.state !== "inactive") recorder.stop();
          });
        },
        Math.max(200, durationSeconds * 1000),
      );
    });

    const blob = new Blob(chunks, { type: chosenMime });
    if (blob.size === 0) throw new Error("MediaRecorder produced an empty video");
    return blob;
  } finally {
    if (abort) signal?.removeEventListener("abort", abort);
    window.clearInterval(pulses);
    window.clearTimeout(timeout);
    if (frame !== undefined) cancelAnimationFrame(frame);
    stream.getTracks().forEach((track) => track.stop());
  }
};
