import { useCallback, useRef, type RefObject } from "react";
import { createReadableVideo } from "utils/decodeMedia";
import type { SourceVideoWithObjectUrl, VideoFrameCallbackVideo } from "../helpers";

interface UseSaveAsRenderSyncOptions {
  outputCanvasRef: RefObject<HTMLCanvasElement | null>;
  scaledCanvasRef: RefObject<HTMLCanvasElement | null>;
  canvasWidth: number;
  canvasHeight: number;
  mult: number;
}

export const useSaveAsRenderSync = ({
  outputCanvasRef,
  scaledCanvasRef,
  canvasWidth,
  canvasHeight,
  mult,
}: UseSaveAsRenderSyncOptions) => {
  const targetSizeRef = useRef({ canvasWidth, canvasHeight, mult });
  targetSizeRef.current = { canvasWidth, canvasHeight, mult };

  const getScaledCanvas = useCallback((): HTMLCanvasElement | null => {
    const source = outputCanvasRef.current;
    if (!source) return null;
    let scaled = scaledCanvasRef.current;
    if (!scaled) {
      scaled = document.createElement("canvas");
      scaledCanvasRef.current = scaled;
    }
    const targetWidth = targetSizeRef.current.canvasWidth * targetSizeRef.current.mult;
    const targetHeight = targetSizeRef.current.canvasHeight * targetSizeRef.current.mult;
    if (scaled.width !== targetWidth) scaled.width = targetWidth;
    if (scaled.height !== targetHeight) scaled.height = targetHeight;
    const ctx = scaled.getContext("2d");
    if (!ctx) return null;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, scaled.width, scaled.height);
    ctx.drawImage(source, 0, 0, scaled.width, scaled.height);
    return scaled;
  }, [outputCanvasRef, scaledCanvasRef]);

  const waitForVideoSeekSettled = useCallback(
    async (vid: HTMLVideoElement, targetTime: number, expectedFrameMs: number) => {
      if (Math.abs((vid.currentTime || 0) - targetTime) > 0.0005) {
        await new Promise<void>((resolve) => {
          const onSeeked = () => {
            vid.removeEventListener("seeked", onSeeked);
            resolve();
          };
          vid.addEventListener("seeked", onSeeked);
          vid.currentTime = targetTime;
        });
      }

      await new Promise((resolve) => requestAnimationFrame(resolve));
      await new Promise((resolve) => requestAnimationFrame(resolve));

      if ("requestVideoFrameCallback" in vid) {
        await Promise.race([
          new Promise<void>((resolve) => {
            const callbackId = (vid as VideoFrameCallbackVideo).requestVideoFrameCallback?.(() =>
              resolve(),
            );
            window.setTimeout(
              () => {
                if (
                  typeof (vid as VideoFrameCallbackVideo).cancelVideoFrameCallback === "function" &&
                  callbackId != null
                ) {
                  try {
                    (vid as VideoFrameCallbackVideo).cancelVideoFrameCallback?.(callbackId);
                  } catch {
                    // ignore cancel races
                  }
                }
                resolve();
              },
              Math.max(32, Math.round(expectedFrameMs * 2)),
            );
          }),
          new Promise<void>((resolve) => {
            window.setTimeout(resolve, Math.max(32, Math.round(expectedFrameMs * 2)));
          }),
        ]);
      }
    },
    [],
  );

  const createHiddenExportVideo = useCallback(async (video: HTMLVideoElement) => {
    const source = (video as SourceVideoWithObjectUrl).__objectUrl || video.currentSrc || video.src;
    if (!source) {
      throw new Error("No source video URL is available for export.");
    }

    const clone = createReadableVideo();
    clone.muted = true;
    clone.playsInline = true;
    clone.preload = "auto";
    clone.src = source;

    await new Promise<void>((resolve, reject) => {
      const onLoadedMetadata = () => {
        cleanup();
        resolve();
      };
      const onError = () => {
        cleanup();
        reject(new Error("Failed to initialize export video source."));
      };
      const cleanup = () => {
        clone.removeEventListener("loadedmetadata", onLoadedMetadata);
        clone.removeEventListener("error", onError);
      };
      clone.addEventListener("loadedmetadata", onLoadedMetadata);
      clone.addEventListener("error", onError);
      clone.load();
    });

    return clone;
  }, []);

  return {
    getScaledCanvas,
    waitForVideoSeekSettled,
    createHiddenExportVideo,
  };
};
