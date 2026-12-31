import { t } from "@src/i18n";
import { markFinished } from "@src/pwa/attention";
import { useCallback, type RefObject } from "react";
import type { FilterActions } from "context/filterContextValue";
import { fastestRate, type CaptureMode } from "../constants";
import { copyBlobWithFeedback, saveBlob } from "../export/blobActions";
import { findVideoLength } from "../export/videoLength";
import { exportFrames, type FrameFormat, type FrameResult } from "../export/exportFrames";
import { startCanvasRecording, startRealtimeLoopRecording } from "../export/realtimeVideoRecording";
import { runReliableVideoExport } from "../export/reliableVideoExport";
import type { VideoFrameSource } from "../export/renderVideoFrames";
import { countFrames, formatSize, stoppedAfter } from "../helpers";
import type {
  RecordingFormat,
  SourceVideoWithObjectUrl,
  VideoFrameCallbackVideo,
} from "../helpers";

interface UseSaveAsExportHandlersOptions {
  seam?: string;
  outputCanvasRef: RefObject<HTMLCanvasElement | null>;
  /** A video file. */
  stateVideo: HTMLVideoElement | null;
  /** Something is shown that has no file, such as a shared screen. */
  live: boolean;
  /** Of `stateVideo` in seconds, or 0 until it is known. */
  videoDuration: number;
  inputCanvas: HTMLCanvasElement | null;
  inputScale: number;
  smoothInput: boolean;
  outputScale: number;
  actions: Pick<FilterActions, "renderFrameForExport" | "clearExportSession">;
  capturing: boolean;
  exporting: boolean;
  format: string;
  profile?: string;
  setProfileError?: (message: string) => void;
  original?: (CanvasImageSource & { width: number; height: number }) | null;
  quality: number;
  includeVideoAudio: boolean;
  activeRecFormat: RecordingFormat | null;
  bitrate: number;
  autoBitrate: boolean;
  autoRecordFps: boolean;
  recordFps: number;
  videoLoopMode: CaptureMode;
  reliableScope: "loop" | "range";
  reliableRangeStart: number;
  reliableRangeEnd: number;
  frames: number;
  gifFps: number;
  loopAutoFps: boolean;
  loopExportScope: "loop" | "range";
  loopRangeStart: number;
  loopRangeEnd: number;
  contactColumns: number;
  videoFormat: string;
  mediaRecorderRef: RefObject<MediaRecorder | null>;
  streamRef: RefObject<MediaStream | null>;
  chunksRef: RefObject<BlobPart[]>;
  timerRef: RefObject<number | null>;
  exportAbortRef: RefObject<boolean>;
  recordedBlob: Blob | null;
  frameResult: FrameResult | null;
  setRecordedResult: (blob: Blob | null) => void;
  setFrameResult: (result: FrameResult | null) => void;
  setCopySuccess: (value: boolean) => void;
  setCapturing: (value: boolean) => void;
  setRecordingTime: (value: number | ((previous: number) => number)) => void;
  setExporting: (value: boolean) => void;
  setStopping: (stopping: boolean) => void;
  updateProgress: (message: string | null, value?: number | null) => void;
  clearProgress: () => void;
  getScaledCanvas: () => HTMLCanvasElement | null;
  /** Draws a finished frame in the window. */
  showFrame: (frame: HTMLCanvasElement) => void;
  waitForVideoSeekSettled: VideoFrameSource["waitForVideoSeekSettled"];
  createHiddenExportVideo: VideoFrameSource["createHiddenExportVideo"];
  setManualPause: (video: HTMLVideoElement | null, manualPause: boolean) => void;
}

const RESULT_EXTENSIONS: Record<FrameFormat, string> = {
  gif: "gif",
  apng: "png",
  sequence: "zip",
  contact: "png",
};

/** The chosen part of a video, in seconds. */
const rangeOf = (
  lengthSec: number,
  scope: "loop" | "range",
  start: number,
  end: number,
): { startSec: number; endSec: number } => {
  if (scope === "loop") return { startSec: 0, endSec: lengthSec };
  const startSec = Math.max(0, Math.min(lengthSec, start));
  return { startSec, endSec: Math.max(startSec + 0.001, Math.min(lengthSec, end)) };
};

const messageOf = (error: unknown) =>
  error instanceof Error && error.message ? error.message : t("The export failed.");

export const useSaveAsExportHandlers = ({
  seam = "0",
  outputCanvasRef,
  stateVideo,
  live,
  videoDuration,
  inputCanvas,
  inputScale,
  smoothInput,
  outputScale,
  actions,
  capturing,
  exporting,
  format,
  profile,
  setProfileError,
  original,
  quality,
  includeVideoAudio,
  activeRecFormat,
  bitrate,
  autoBitrate,
  autoRecordFps,
  recordFps,
  videoLoopMode,
  reliableScope,
  reliableRangeStart,
  reliableRangeEnd,
  frames,
  gifFps,
  loopAutoFps,
  loopExportScope,
  loopRangeStart,
  loopRangeEnd,
  contactColumns,
  videoFormat,
  mediaRecorderRef,
  streamRef,
  chunksRef,
  timerRef,
  exportAbortRef,
  recordedBlob,
  frameResult,
  setRecordedResult,
  setFrameResult,
  setCopySuccess,
  setCapturing,
  setRecordingTime,
  setExporting,
  setStopping,
  updateProgress,
  clearProgress,
  getScaledCanvas,
  showFrame,
  waitForVideoSeekSettled,
  createHiddenExportVideo,
  setManualPause,
}: UseSaveAsExportHandlersOptions) => {
  const handleSave = useCallback(() => {
    const canvas = getScaledCanvas();
    if (!canvas) return;
    if (format === "png" && (profile === "srgb16" || profile === "pq16")) {
      setProfileError?.("");
      void import("../export/deepPng")
        .then(({ deepCanvas }) => deepCanvas(canvas, profile === "pq16"))
        .then((blob) => saveBlob(blob, "png"))
        .catch((error) => setProfileError?.(messageOf(error)));
      return;
    }
    if (format === "png" && (profile === "display-p3" || profile === "srgb")) {
      setProfileError?.("");
      void import("../export/profilePng")
        .then(({ profilePng }) =>
          profilePng(
            canvas,
            profile,
            original && original.width === canvas.width && original.height === canvas.height
              ? original
              : null,
          ),
        )
        .then((blob) => saveBlob(blob, "png"))
        .catch((error) => setProfileError?.(messageOf(error)));
      return;
    }
    const mimeType = `image/${format}`;
    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        saveBlob(blob, format);
      },
      mimeType,
      format === "png" ? undefined : quality,
    );
  }, [getScaledCanvas, format, quality, profile, setProfileError, original]);

  const handleCopy = useCallback(async () => {
    const canvas = getScaledCanvas();
    if (!canvas) return;
    canvas.toBlob(async (blob) => {
      if (!blob) return;
      await copyBlobWithFeedback(blob, setCopySuccess, "Image clipboard copy failed:");
    }, "image/png");
  }, [getScaledCanvas, setCopySuccess]);

  const handleRecord = useCallback(() => {
    if (capturing) {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
        mediaRecorderRef.current.stop();
      }
      if (timerRef.current) clearInterval(timerRef.current);
      timerRef.current = null;
      setCapturing(false);
      return;
    }

    const source = outputCanvasRef.current;
    if (!source) return;

    const fps = autoRecordFps ? undefined : recordFps;
    startCanvasRecording({
      sourceCanvas: source,
      sourceVideo: stateVideo ? (stateVideo as VideoFrameCallbackVideo) : null,
      includeVideoAudio,
      fps,
      recordingFormat: activeRecFormat,
      autoBitrate,
      bitrateMbps: bitrate,
      mediaRecorderRef,
      streamRef,
      chunksRef,
      onBlobReady: (blob) => {
        // A canvas gives a picture only when it changes.
        if (blob.size === 0) {
          updateProgress(t("Nothing moved, so there is nothing to save."));
          return;
        }
        setRecordedResult(blob);
        clearProgress();
      },
      onStart: () => {
        setCapturing(true);
        setRecordingTime(0);
        setRecordedResult(null);
        clearProgress();
        timerRef.current = window.setInterval(() => {
          setRecordingTime((time) => time + 1);
        }, 1000);
      },
      onStop: () => {
        if (timerRef.current) clearInterval(timerRef.current);
        timerRef.current = null;
      },
    });
  }, [
    capturing,
    outputCanvasRef,
    stateVideo,
    includeVideoAudio,
    activeRecFormat,
    bitrate,
    autoBitrate,
    autoRecordFps,
    recordFps,
    mediaRecorderRef,
    streamRef,
    chunksRef,
    setRecordedResult,
    clearProgress,
    updateProgress,
    setCapturing,
    setRecordingTime,
    timerRef,
  ]);

  const handleSaveVideo = useCallback(() => {
    if (!recordedBlob) return;
    const ext = recordedBlob.type.includes("mp4")
      ? "mp4"
      : recordedBlob.type.includes("webm")
        ? "webm"
        : activeRecFormat?.ext || "webm";
    saveBlob(recordedBlob, ext);
  }, [recordedBlob, activeRecFormat]);

  const handleCopyVideo = useCallback(async () => {
    await copyBlobWithFeedback(
      recordedBlob,
      setCopySuccess,
      "Video clipboard copy failed (browser may not support video mime type):",
    );
  }, [recordedBlob, setCopySuccess]);

  const handleSaveFrames = useCallback(() => {
    if (frameResult) saveBlob(frameResult.blob, RESULT_EXTENSIONS[frameResult.format]);
  }, [frameResult]);

  const handleCopyFrames = useCallback(async () => {
    await copyBlobWithFeedback(
      frameResult?.blob ?? null,
      setCopySuccess,
      "Clipboard copy failed (the browser may not support this format):",
    );
  }, [frameResult, setCopySuccess]);

  const handleAbortExport = useCallback(() => {
    exportAbortRef.current = true;
    setStopping(true);
  }, [exportAbortRef, setStopping]);

  /** Runs an export with playback paused, and shows its message or its error. */
  const runExport = async (render: () => Promise<string | null>) => {
    const playing = stateVideo && !stateVideo.paused;
    if (playing) {
      setManualPause(stateVideo, true);
      stateVideo.pause();
    }
    exportAbortRef.current = false;
    setExporting(true);
    try {
      const message = await render();
      updateProgress(
        message ?? (exportAbortRef.current ? t("Stopped. Nothing to save.") : null),
        null,
      );
    } catch (error) {
      console.error("Export failed:", error);
      updateProgress(messageOf(error), null);
    } finally {
      exportAbortRef.current = false;
      setStopping(false);
      setExporting(false);
      markFinished();
      if (playing) {
        setManualPause(stateVideo, false);
        stateVideo.play().catch(() => {});
      }
    }
  };

  const videoSource = (video: HTMLVideoElement, lengthSec: number): VideoFrameSource => ({
    seam,
    video,
    lengthSec,
    sourceUrl:
      (video as SourceVideoWithObjectUrl).__objectUrl || video.currentSrc || video.src || null,
    inputScale,
    smoothInput,
    outputScale,
    // Unlike the canvas on the stage, a frame of the file has no layers on it yet.
    renderFrameForExport: (canvas, frame) =>
      actions.renderFrameForExport(canvas, { ...frame, withLayers: true }),
    clearExportSession: actions.clearExportSession,
    createHiddenExportVideo,
    waitForVideoSeekSettled,
  });

  const handleRecordLoop = () => {
    if (!stateVideo || capturing) return;
    if (exporting) {
      handleAbortExport();
      return;
    }
    if (videoLoopMode === "offline") {
      setRecordedResult(null);
      void runExport(async () => {
        updateProgress(t("Reading the source"), null);
        const lengthSec =
          videoDuration || (await findVideoLength(stateVideo, createHiddenExportVideo));
        const result = await runReliableVideoExport({
          source: videoSource(stateVideo, lengthSec),
          fps: autoRecordFps ? null : recordFps,
          bitrate: autoBitrate ? undefined : bitrate * 1_000_000,
          ...rangeOf(lengthSec, reliableScope, reliableRangeStart, reliableRangeEnd),
          includeAudio: includeVideoAudio,
          isAborted: () => exportAbortRef.current,
          updateProgress,
          showFrame,
        });
        if (!result) return null;
        setRecordedResult(result.blob);
        return [
          result.aborted
            ? stoppedAfter(result.frameCount)
            : t("Video ready, {countFrames}.", { countFrames: countFrames(result.frameCount) }),
          `${formatSize(result.blob.size)}.`,
          result.audioUnavailable ? t("The source audio could not be read, so it is silent.") : "",
          result.inexact
            ? t("This file could not be read frame by frame, so some may repeat or be missing.")
            : "",
        ]
          .filter(Boolean)
          .join(" ");
      });
      return;
    }

    const source = outputCanvasRef.current;
    if (!source) return;
    startRealtimeLoopRecording({
      video: stateVideo,
      ...(reliableScope === "range" && { start: reliableRangeStart, end: reliableRangeEnd }),
      sourceCanvas: source,
      sourceVideo: stateVideo as VideoFrameCallbackVideo,
      includeVideoAudio,
      fps: autoRecordFps ? undefined : recordFps,
      recordingFormat: activeRecFormat,
      autoBitrate,
      bitrateMbps: bitrate,
      mediaRecorderRef,
      streamRef,
      chunksRef,
      timerRef,
      setCapturing,
      setRecordingTime,
      clearRecordedResult: () => setRecordedResult(null),
      onBlobReady: setRecordedResult,
    });
  };

  const handleVideoExport = () => {
    const frameFormat = videoFormat as FrameFormat;
    setFrameResult(null);
    void runExport(async () => {
      let source: Parameters<typeof exportFrames>[0]["source"];
      if (stateVideo) {
        updateProgress(t("Reading the source"), null);
        const lengthSec =
          videoDuration || (await findVideoLength(stateVideo, createHiddenExportVideo));
        source = {
          kind: "video",
          source: videoSource(stateVideo, lengthSec),
          ...rangeOf(lengthSec, loopExportScope, loopRangeStart, loopRangeEnd),
        };
      } else if (live || !inputCanvas) {
        source = { kind: "live", getScaledCanvas };
      } else {
        source = {
          kind: "still",
          input: inputCanvas,
          outputScale,
          renderFrameForExport: (canvas, frame) =>
            actions.renderFrameForExport(canvas, { ...frame, withLayers: true }),
          clearExportSession: actions.clearExportSession,
        };
      }
      const result = await exportFrames({
        format: frameFormat,
        source,
        fps: stateVideo && loopAutoFps ? null : Math.min(gifFps, fastestRate(videoFormat)),
        frameCount: frames,
        columns: contactColumns,
        isAborted: () => exportAbortRef.current,
        updateProgress,
        showFrame,
      });
      setFrameResult(result);
      return result ? `${result.note} ${formatSize(result.blob.size)}.` : null;
    });
  };

  return {
    handleSave,
    handleCopy,
    handleRecord,
    handleSaveVideo,
    handleCopyVideo,
    handleSaveFrames,
    handleCopyFrames,
    handleAbortExport,
    handleRecordLoop,
    handleVideoExport,
  };
};
