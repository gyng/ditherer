import { t } from "@src/i18n";
import { useStayAwake } from "@src/pwa/attention";
import { useState, useRef, useEffect, useCallback } from "react";
import { useFilter } from "context/useFilter";
import { filterList, hasTemporalBehavior, SCALING_ALGORITHM } from "@gyng/ditherer-filters";
import { layersMove } from "utils/layers";
import { GIF_MEMORY_LIMIT, PREVIEW_SIZE, type CaptureMode } from "./constants";
import { getReliableVideoSupport, type ReliableVideoSupport } from "./export/offlineVideoEncode";
import { ExportDialog } from "./ui/ExportDialog";
import { detectRecordingFormats, type ManagedVideoElement } from "./helpers";
import { findVideoLength } from "./export/videoLength";
import { useSavedPreview } from "./hooks/useSavedPreview";
import { useSaveAsResults } from "./hooks/useSaveAsResults";
import { useSaveAsExportHandlers } from "./hooks/useSaveAsExportHandlers";
import type { Marks } from "utils/marks";
import { isLiveVideo } from "utils/liveVideo";
import { useSaveAsRenderSync } from "./hooks/useSaveAsRenderSync";

interface SaveAsProps {
  outputCanvasRef: React.RefObject<HTMLCanvasElement | null>;
  onClose: () => void;
  /** The part of a video to export, or none for all of it. */
  marks: Marks | null;
  setMarks: React.Dispatch<React.SetStateAction<Marks | null>>;
  renderSeekBar: (disabled: boolean) => React.ReactNode;
}

const SaveAs = ({ outputCanvasRef, onClose, marks, setMarks, renderSeekBar }: SaveAsProps) => {
  const { state, actions } = useFilter();
  const temporalFilterNamesRef = useRef(
    new Set(filterList.filter(hasTemporalBehavior).map((entry) => entry.filter.name)),
  );

  // Tab
  const hasTemporalFilter = (state.chain || []).some(
    (entry) => entry.enabled !== false && temporalFilterNamesRef.current.has(entry.filter?.name),
  );
  /** Its own frames set how many there are to export, so that it loops. */
  const drawn = state.video ? null : state.animation;
  const isAnimated =
    !!state.video || actions.isAnimating() || layersMove(state.layers) || Boolean(drawn);
  // A shared screen has no start to render from, so it is recorded as it plays.
  const sourceVideo = isLiveVideo(state.video) ? null : state.video;
  const showVideoTab = isAnimated || hasTemporalFilter || state.realtimeFiltering;
  // Default to Video tab only when input is actually video/animated, not just because realtime is on
  const [activeTab, setActiveTab] = useState<"image" | "video">(isAnimated ? "video" : "image");

  // Image settings
  const [profile, setProfile] = useState("auto");
  const [profileError, setProfileError] = useState("");
  const [original, setNative] = useState<HTMLCanvasElement | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [format, setFormat] = useState("png");
  const [quality, setQuality] = useState(0.92);
  const [resolution, setResolution] = useState("1");
  const [customMultiplier, setCustomMultiplier] = useState(2);

  // Video settings
  const [recordingFormats] = useState(() => detectRecordingFormats());
  const [videoFormat, setVideoFormat] = useState(drawn ? "gif" : "recording"); // "recording" | "gif" | "sequence" | "contact"
  const [selectedRecFormat, setSelectedRecFormat] = useState(0); // index into recordingFormats
  const [autoBitrate, setAutoBitrate] = useState(true);
  const [bitrate, setBitrate] = useState(2.5);
  const [autoRecordFps, setAutoRecordFps] = useState(true);
  const [recordFps, setRecordFps] = useState(30);
  const [includeVideoAudio, setIncludeVideoAudio] = useState(true);
  const [videoLoopMode, setVideoLoopMode] = useState<CaptureMode>(
    sourceVideo ? "offline" : "realtime",
  );
  const [videoDuration, setVideoDuration] = useState(0);
  // One part for every format, as it is marked on the seek bar.
  const scope = marks ? ("range" as const) : ("loop" as const);
  const rangeStart = marks?.start ?? 0;
  const rangeEnd = marks?.end ?? videoDuration;
  const setScope = (next: "loop" | "range") => {
    // Until the length is known there is no part to take.
    if (next === "range" && !videoDuration) return;
    setMarks(next === "range" ? { start: 0, end: videoDuration } : null);
  };
  const setRangeStart = (start: number) =>
    setMarks((now) => ({ start, end: now?.end ?? videoDuration }));
  const setRangeEnd = (end: number) => setMarks((now) => ({ start: now?.start ?? 0, end }));
  const [frames, setFrames] = useState(drawn?.frames ?? 30);
  const [gifFps, setGifFps] = useState(drawn?.fps ?? 10);
  const [contactColumns, setContactColumns] = useState(5);
  const [seam, setSeam] = useState("0");
  const [loopAutoFps, setLoopAutoFps] = useState(!drawn);

  // Recording state
  const [capturing, setCapturing] = useState(false);
  const playsRef = useRef(() => () => {});
  playsRef.current = () => {
    if (!drawn || state.playingFrame !== null) return () => {};
    actions.showFrame(0, true);
    return () => actions.showFrame(state.frame);
  };
  // A recording takes what the stage shows, so its frames have to play.
  useEffect(() => (capturing ? playsRef.current() : undefined), [capturing]);
  const [recordingTime, setRecordingTime] = useState(0);
  const [sourceTime, setSourceTime] = useState(0);
  const [sourceDuration, setSourceDuration] = useState(0);
  const [reliableVideoSupport, setReliableVideoSupport] = useState<ReliableVideoSupport | null>(
    null,
  );
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const timerRef = useRef<number | null>(null);
  const exportAbortRef = useRef(false);
  const previewRef = useRef<HTMLCanvasElement | null>(null);
  const scaledCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // Export state
  const [exporting, setExporting] = useState(false);
  useStayAwake(exporting);
  const [stopping, setStopping] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [progressValue, setProgressValue] = useState<number | null>(null);
  const [copySuccess, setCopySuccess] = useState(false);
  const { recordedBlob, recordedUrl, frameResult, frameUrl, setRecordedResult, setFrameResult } =
    useSaveAsResults();

  const updateProgress = useCallback((message: string | null, value?: number | null) => {
    setProgress(message);
    if (value == null || !Number.isFinite(value)) {
      setProgressValue(null);
      return;
    }
    setProgressValue(Math.max(0, Math.min(1, value)));
  }, []);

  const clearProgress = useCallback(() => {
    setProgress(null);
    setProgressValue(null);
  }, []);

  const setManualPause = useCallback((video: HTMLVideoElement | null, manualPause: boolean) => {
    if (!video) return;
    (video as ManagedVideoElement).__manualPause = manualPause;
  }, []);

  useEffect(() => {
    if (!sourceVideo) {
      setIncludeVideoAudio(false);
      return;
    }
    setIncludeVideoAudio(true);
  }, [sourceVideo]);

  const activeRecFormat = recordingFormats[selectedRecFormat] ?? recordingFormats[0];
  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      if (streamRef.current) streamRef.current.getTracks().forEach((t) => t.stop());
    };
  }, []);

  // While recording with a video source, mirror its currentTime/duration for the seekbar
  useEffect(() => {
    if (!capturing) return;
    const vid = sourceVideo;
    if (!vid) return;
    const onUpdate = () => {
      setSourceTime(vid.currentTime);
      setSourceDuration(Number.isFinite(vid.duration) ? vid.duration : videoDuration);
    };
    vid.addEventListener("timeupdate", onUpdate);
    vid.addEventListener("durationchange", onUpdate);
    onUpdate();
    return () => {
      vid.removeEventListener("timeupdate", onUpdate);
      vid.removeEventListener("durationchange", onUpdate);
    };
  }, [capturing, sourceVideo, videoDuration]);

  // Wire video element to live stream while recording, then to recorded blob URL
  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    if (capturing && streamRef.current) {
      el.srcObject = streamRef.current;
      el.muted = true; // avoid feedback during recording
      el.play().catch(() => {});
    } else if (recordedUrl) {
      el.srcObject = null;
      el.src = recordedUrl;
      el.muted = false;
      el.play().catch(() => {});
    }
    // The player is a new one after another tab or format was shown.
  }, [activeTab, capturing, recordedUrl, videoFormat]);

  // -- Helpers --

  const canvas = outputCanvasRef.current;
  // The App updates the mounted output canvas in a parent effect. Reading only
  // the ref during this child render can therefore expose the previous frame's
  // dimensions in the dialog while the save handler later encodes the updated
  // canvas. Derive the advertised size from the same output state that triggers
  // that parent draw, with the live canvas as the initial/fallback source.
  const canvasWidth = state.outputImage
    ? Math.round(state.outputImage.width * state.outputScale)
    : (canvas?.width ?? 0);
  const canvasHeight = state.outputImage
    ? Math.round(state.outputImage.height * state.outputScale)
    : (canvas?.height ?? 0);
  const canvasReady = canvasWidth > 0 && canvasHeight > 0;
  const mult = resolution === "custom" ? customMultiplier : parseInt(resolution);
  const exportW = canvasWidth * mult;
  const exportH = canvasHeight * mult;
  const largeExport = exportW > 4096 || exportH > 4096;

  useEffect(() => {
    const controller = new AbortController();
    setNative(null);
    setPreparing(false);
    if (activeTab === "image" && format === "png" && profile === "display-p3") {
      setPreparing(true);
      void import("./export/nativeP3")
        .then(({ nativeP3 }) => nativeP3(state, exportW, exportH, controller.signal))
        .then((canvas) => {
          if (!controller.signal.aborted) setNative(canvas);
        })
        .catch(() => {})
        .finally(() => {
          if (!controller.signal.aborted) setPreparing(false);
        });
    }
    return () => controller.abort();
  }, [
    activeTab,
    format,
    profile,
    exportW,
    exportH,
    state.inputImage,
    state.chain,
    state.video,
    state.convertGrayscale,
    state.linearize,
    state.layers,
  ]);
  /** Smaller than the export: it is only looked at. */
  const showFrame = useCallback((frame: HTMLCanvasElement | ImageBitmap) => {
    const preview = previewRef.current;
    const context =
      preview?.dataset.p3 !== undefined
        ? (preview.getContext("2d", { colorSpace: "display-p3" }) ?? preview.getContext("2d"))
        : preview?.getContext("2d");
    if (!preview || !context || !frame.width || !frame.height) return;
    const scale = Math.min(1, PREVIEW_SIZE / Math.max(frame.width, frame.height));
    const width = Math.max(1, Math.round(frame.width * scale));
    const height = Math.max(1, Math.round(frame.height * scale));
    if (preview.width !== width) preview.width = width;
    if (preview.height !== height) preview.height = height;
    // What is see-through would show the picture before it.
    context.clearRect(0, 0, width, height);
    context.drawImage(frame, 0, 0, width, height);
  }, []);

  const { showSaved, dropSaved } = useSavedPreview(showFrame);
  const hasFrameResult = frameResult?.format === videoFormat;
  // Until something is rendered, the window shows what is on the stage.
  useEffect(() => {
    // Not the result alone, as some layers are drawn on it.
    const current =
      (activeTab === "image" && format === "png" && profile === "display-p3" && original) ||
      (outputCanvasRef.current ?? state.outputImage);
    const asSaved = !exporting && activeTab === "image" && format !== "png";
    if (!asSaved) dropSaved();
    if (exporting || !(current instanceof HTMLCanvasElement)) return;
    if (asSaved) void showSaved(current, `image/${format}`, quality);
    else showFrame(current);
  }, [
    activeTab,
    exporting,
    format,
    hasFrameResult,
    original,
    profile,
    quality,
    recordedUrl,
    state.outputImage,
    videoFormat,
  ]);

  const { getScaledCanvas, waitForVideoSeekSettled, createHiddenExportVideo } = useSaveAsRenderSync(
    {
      outputCanvasRef,
      scaledCanvasRef,
      canvasWidth,
      canvasHeight,
      mult,
    },
  );

  useEffect(() => {
    setVideoDuration(0);
    if (!sourceVideo) return;
    let current = true;
    findVideoLength(sourceVideo, createHiddenExportVideo).then(
      (length) => {
        if (!current) return;
        setVideoDuration(length);
      },
      // Exporting asks again, and shows why it failed.
      () => {},
    );
    return () => {
      current = false;
    };
  }, [sourceVideo, createHiddenExportVideo]);

  useEffect(() => {
    let cancelled = false;

    const video = sourceVideo;
    if (!video || !canvasReady) {
      setReliableVideoSupport(null);
      return () => {
        cancelled = true;
      };
    }

    // Any usual rate: support depends on the size, and the rate is known once the file is read.
    const fps = autoRecordFps ? 30 : recordFps;
    const needsAudio = includeVideoAudio;

    getReliableVideoSupport(exportW, exportH, fps, needsAudio)
      .then((support) => {
        if (!cancelled) {
          setReliableVideoSupport(support);
        }
      })
      .catch((error) => {
        if (!cancelled) {
          setReliableVideoSupport({
            supported: false,
            reason:
              error instanceof Error
                ? error.message
                : t("Reliable export support could not be determined."),
            audio: false,
          });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [sourceVideo, includeVideoAudio, canvasReady, exportW, exportH, autoRecordFps, recordFps]);

  const {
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
  } = useSaveAsExportHandlers({
    seam:
      videoFormat === "contact" || (videoFormat === "recording" && seam === "reverse") ? "0" : seam,
    outputCanvasRef,
    stateVideo: sourceVideo,
    live: !!state.video && !sourceVideo,
    videoDuration,
    inputCanvas: state.inputCanvas instanceof HTMLCanvasElement ? state.inputCanvas : null,
    inputScale: state.scale,
    smoothInput: state.scalingAlgorithm === SCALING_ALGORITHM.AUTO,
    outputScale: state.outputScale * mult,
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
    reliableScope: scope,
    reliableRangeStart: rangeStart,
    reliableRangeEnd: rangeEnd,
    frames,
    gifFps,
    loopAutoFps,
    loopExportScope: scope,
    loopRangeStart: rangeStart,
    loopRangeEnd: rangeEnd,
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
  });

  const videoFormats = [
    ...(recordingFormats.length > 0 ? ["recording"] : []),
    "gif",
    "apng",
    "sequence",
    "contact",
  ];

  const recordingPanelProps = {
    hasSourceVideo: !!sourceVideo,
    sourceDuration,
    sourceTime,
    exporting,
    stopping,
    capturing,
    copySuccess,
    recordingTime,
    videoLoopMode,
    includeVideoAudio,
    reliableVideoSupport,
    recordingFormats,
    activeRecFormatLabel: activeRecFormat?.label || "",
    autoRecordFps,
    recordFps,
    autoBitrate,
    bitrate,
    reliableScope: scope,
    reliableRangeStart: rangeStart,
    reliableRangeEnd: rangeEnd,
    videoDuration,
    recordedUrl,
    recordedBlob,
    progress,
    progressValue,
    onSetVideoLoopMode: setVideoLoopMode,
    onSetIncludeVideoAudio: setIncludeVideoAudio,
    onSetSelectedRecFormat: (value: string) => {
      const idx = recordingFormats.findIndex((entry) => entry.label === value);
      if (idx >= 0) setSelectedRecFormat(idx);
    },
    onSetAutoRecordFps: setAutoRecordFps,
    onSetRecordFps: setRecordFps,
    onSetAutoBitrate: setAutoBitrate,
    onSetBitrate: setBitrate,
    onSetReliableScope: setScope,
    onSetReliableRangeStart: setRangeStart,
    onSetReliableRangeEnd: setRangeEnd,
    onRecord: handleRecord,
    onRecordLoop: handleRecordLoop,
    videoPreviewRef: videoRef,
    onSaveVideo: handleSaveVideo,
    onCopyVideo: handleCopyVideo,
  };

  const frameExportPanelProps = {
    hasSourceVideo: !!sourceVideo,
    exporting,
    stopping,
    copySuccess,
    videoFormat,
    frames,
    loopAutoFps,
    gifFps,
    contactColumns,
    videoDuration,
    loopExportScope: scope,
    loopRangeStart: rangeStart,
    loopRangeEnd: rangeEnd,
    result: hasFrameResult ? frameResult : null,
    resultUrl: frameUrl,
    progress,
    progressValue,
    onSetFrames: setFrames,
    onSetLoopAutoFps: setLoopAutoFps,
    onSetGifFps: setGifFps,
    onSetContactColumns: setContactColumns,
    onSetLoopExportScope: setScope,
    onSetLoopRangeStart: setRangeStart,
    onSetLoopRangeEnd: setRangeEnd,
    onAbortExport: handleAbortExport,
    onVideoExport: handleVideoExport,
    onSaveFrames: handleSaveFrames,
    onCopyFrames: handleCopyFrames,
  };

  const imageProps = {
    preparing,
    native: !!original,
    profile,
    setProfile: (value: string) => {
      setProfile(value);
      setProfileError("");
    },
    profileError,
    previewRef,
    format,
    quality,
    resolution,
    customMultiplier,
    canvasWidth,
    canvasHeight,
    exportWidth: exportW,
    exportHeight: exportH,
    largeExport,
    canvasReady: !!canvasReady,
    copySuccess,
    setFormat,
    setQuality,
    setResolution,
    setCustomMultiplier,
    onSave: handleSave,
    onCopy: handleCopy,
  };

  // Recording as it plays takes the stage as it is.
  const recordsStage = videoFormat === "recording" && videoLoopMode === "realtime";
  const videoWidth = recordsStage ? canvasWidth : exportW;
  const videoHeight = recordsStage ? canvasHeight : exportH;
  const gifSec = marks ? marks.end - marks.start : videoDuration;
  // The rate of the source is known only once it is read, and is seldom above 30.
  const gifFrames = sourceVideo ? gifSec * (loopAutoFps ? 30 : gifFps) : frames;
  const videoProps = {
    seam: videoFormat === "recording" && seam === "reverse" ? "0" : seam,
    setSeam: (value: string) => {
      setSeam(value);
      setFrameResult(null);
      setRecordedResult(null);
    },
    heavyGif: videoFormat === "gif" && gifFrames * exportW * exportH * 4 > GIF_MEMORY_LIMIT,
    videoFormat,
    videoFormats,
    previewRef,
    size: canvasReady ? `${videoWidth} × ${videoHeight}` : null,
    canResize: !recordsStage,
    resolution,
    customMultiplier,
    setResolution,
    setCustomMultiplier,
    largeExport: largeExport && !recordsStage,
    onSetVideoFormat: (value: string) => {
      setVideoFormat(value);
      clearProgress();
      if (drawn) setFrames(drawn.frames);
      else if (value === "contact") setFrames(30);
      if (value === "contact") setContactColumns(5);
    },
    recordingPanel: recordingPanelProps,
    frameExportPanel: frameExportPanelProps,
  };

  return (
    <ExportDialog
      activeTab={activeTab}
      onTabChange={setActiveTab}
      showVideoTab={showVideoTab}
      busy={capturing || exporting}
      seekBar={sourceVideo ? renderSeekBar(capturing || exporting) : null}
      onClose={onClose}
      image={imageProps}
      video={videoProps}
    />
  );
};

export default SaveAs;
