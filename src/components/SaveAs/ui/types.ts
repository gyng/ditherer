import type { CaptureMode } from "../constants";
import type { FrameResult } from "../export/exportFrames";
import type { RecordingFormat } from "../helpers";
import type { ReliableVideoSupport } from "../export/offlineVideoEncode";

export interface RecordingPanelProps {
  hasSourceVideo: boolean;
  sourceDuration: number;
  sourceTime: number;
  exporting: boolean;
  /** Asked to stop, and finishing what there is. */
  stopping: boolean;
  capturing: boolean;
  copySuccess: boolean;
  recordingTime: number;
  videoLoopMode: CaptureMode;
  includeVideoAudio: boolean;
  reliableVideoSupport: ReliableVideoSupport | null;
  recordingFormats: RecordingFormat[];
  activeRecFormatLabel: string;
  autoRecordFps: boolean;
  recordFps: number;
  autoBitrate: boolean;
  bitrate: number;
  reliableScope: "loop" | "range";
  reliableRangeStart: number;
  reliableRangeEnd: number;
  videoDuration: number;
  recordedUrl: string | null;
  recordedBlob: Blob | null;
  progress: string | null;
  progressValue: number | null;
  onSetVideoLoopMode: (value: CaptureMode) => void;
  onSetIncludeVideoAudio: (value: boolean) => void;
  onSetSelectedRecFormat: (value: string) => void;
  onSetAutoRecordFps: (value: boolean) => void;
  onSetRecordFps: (value: number) => void;
  onSetAutoBitrate: (value: boolean) => void;
  onSetBitrate: (value: number) => void;
  onSetReliableScope: (value: "loop" | "range") => void;
  onSetReliableRangeStart: (value: number) => void;
  onSetReliableRangeEnd: (value: number) => void;
  onRecord: () => void;
  onRecordLoop: () => void;
  videoPreviewRef: React.RefObject<HTMLVideoElement | null>;
  onSaveVideo: () => void;
  onCopyVideo: () => void | Promise<void>;
}

export interface FrameExportPanelProps {
  hasSourceVideo: boolean;
  exporting: boolean;
  /** Asked to stop, and finishing what there is. */
  stopping: boolean;
  copySuccess: boolean;
  videoFormat: string;
  frames: number;
  loopAutoFps: boolean;
  gifFps: number;
  contactColumns: number;
  videoDuration: number;
  loopExportScope: "loop" | "range";
  loopRangeStart: number;
  loopRangeEnd: number;
  /** Of the chosen format, once there is one. */
  result: FrameResult | null;
  resultUrl: string | null;
  progress: string | null;
  progressValue: number | null;
  onSetFrames: (value: number) => void;
  onSetLoopAutoFps: (value: boolean) => void;
  onSetGifFps: (value: number) => void;
  onSetContactColumns: (value: number) => void;
  onSetLoopExportScope: (value: "loop" | "range") => void;
  onSetLoopRangeStart: (value: number) => void;
  onSetLoopRangeEnd: (value: number) => void;
  onAbortExport: () => void;
  onVideoExport: () => void;
  onSaveFrames: () => void;
  onCopyFrames: () => void | Promise<void>;
}

export interface ImageExportProps {
  preparing: boolean;
  native: boolean;
  profile: string;
  setProfile: (value: string) => void;
  profileError: string;
  previewRef: React.RefObject<HTMLCanvasElement | null>;
  format: string;
  quality: number;
  resolution: string;
  customMultiplier: number;
  canvasWidth: number;
  canvasHeight: number;
  exportWidth: number;
  exportHeight: number;
  largeExport: boolean;
  canvasReady: boolean;
  copySuccess: boolean;
  setFormat: (value: string) => void;
  setQuality: (value: number) => void;
  setResolution: (value: string) => void;
  setCustomMultiplier: (value: number) => void;
  onSave: () => void;
  onCopy: () => void | Promise<void>;
}

export interface ResolutionProps {
  resolution: string;
  customMultiplier: number;
  setResolution: (value: string) => void;
  setCustomMultiplier: (value: number) => void;
}

export interface VideoExportProps extends ResolutionProps {
  seam?: string;
  setSeam?: (value: string) => void;
  previewRef: React.RefObject<HTMLCanvasElement | null>;
  /** A GIF this long and large may not fit in memory. */
  heavyGif: boolean;
  /** In pixels, once there is a result. */
  size: string | null;
  canResize: boolean;
  largeExport: boolean;
  videoFormat: string;
  videoFormats: string[];
  onSetVideoFormat: (value: string) => void;
  recordingPanel: RecordingPanelProps;
  frameExportPanel: FrameExportPanelProps;
}
