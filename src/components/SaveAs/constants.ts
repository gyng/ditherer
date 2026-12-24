export const IMAGE_FORMATS = [
  { value: "png", label: "PNG" },
  { value: "jpeg", label: "JPEG" },
  { value: "webp", label: "WebP" },
];

export type CaptureMode = "realtime" | "offline";

export const CAPTURE_MODES: { value: CaptureMode; label: string }[] = [
  { value: "offline", label: "Every frame" },
  { value: "realtime", label: "Realtime" },
];

export const EXPORT_RANGES: { value: "loop" | "range"; label: string }[] = [
  { value: "loop", label: "Whole video" },
  { value: "range", label: "Start to end" },
];

/** In frames a second. */
export const fastestRate = (videoFormat: string) => (videoFormat === "gif" ? 50 : 120);

/** A GIF is made from every frame at once, which is more than a tab can hold for a long video. */
export const GIF_MEMORY_LIMIT = 1_500_000_000;

/** The longest side of the picture shown while exporting. */
export const PREVIEW_SIZE = 720;

export const VIDEO_FORMATS = [
  { value: "recording", label: "Video", hint: "Small files, any length, with sound." },
  { value: "gif", label: "GIF", hint: "Plays anywhere. Up to 256 colors and 50 frames a second." },
  { value: "apng", label: "Animated PNG", hint: "Every color and every frame, in larger files." },
  { value: "sequence", label: "Image sequence", hint: "A PNG of each frame, in a ZIP." },
  { value: "contact", label: "Contact sheet", hint: "Frames side by side, in one PNG." },
];

export const SIZES = [
  { value: "1", label: "1x" },
  { value: "2", label: "2x" },
  { value: "4", label: "4x" },
  { value: "custom", label: "Custom" },
];
