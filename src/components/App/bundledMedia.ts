import { createReadbackCanvas, getReadbackContext } from "@gyng/ditherer-filters";
import {
  TEST_IMAGE_FILES,
  TEST_VIDEO_FILES,
  sharedTestMediaForSource,
  updateTestMediaSearch,
} from "utils/testMediaShare";

export const testAssetUrl = (kind: "image" | "video", file: string) =>
  `${import.meta.env.BASE_URL}test-assets/${kind}/${file}`;

export const TEST_IMAGE_ASSETS = TEST_IMAGE_FILES.map((file) => testAssetUrl("image", file));
export const TEST_VIDEO_ASSETS = TEST_VIDEO_FILES.map((file) => testAssetUrl("video", file));

export const pickRandom = <T>(items: T[]): T => items[Math.floor(Math.random() * items.length)];

export const pickRandomDifferent = <T>(items: T[], previous?: T | null): T => {
  if (items.length <= 1 || previous == null) return pickRandom(items);
  const choices = items.filter((item) => item !== previous);
  return pickRandom(choices.length > 0 ? choices : items);
};

export const DEFAULT_TEST_IMAGE_ASSET = testAssetUrl("image", "pepper.png");
export const DEFAULT_TEST_VIDEO_ASSET = testAssetUrl("video", "akiyo.mp4");
// The address still names the previous file while a new one is decoding.
const openingBeforeInstall = new Set<string>();
const cacheOpenedExamples = () => {
  if (navigator.serviceWorker.controller) {
    for (const url of openingBeforeInstall) {
      // The worker keeps a complete copy. The page already has its own.
      void fetch(url)
        .then((response) => response.body?.cancel())
        .catch(() => {});
    }
  }
  openingBeforeInstall.clear();
};

/** Remember only bundled examples requested before the worker can see them. */
export const keepExampleForOffline = (src: string) => {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
  const workers = navigator.serviceWorker;
  // Installation already keeps both defaults.
  if (workers.controller || src === DEFAULT_TEST_IMAGE_ASSET || src === DEFAULT_TEST_VIDEO_ASSET)
    return;
  if (!TEST_IMAGE_ASSETS.includes(src) && !TEST_VIDEO_ASSETS.includes(src)) return;
  if (!openingBeforeInstall.size)
    workers.addEventListener("controllerchange", cacheOpenedExamples, { once: true });
  openingBeforeInstall.add(src);
};

export const basename = (path: string) => path.split("/").pop() || path;
export const syncSharedTestMediaUrl = (kind: "image" | "video" | null, src?: string) => {
  const media = kind && src ? sharedTestMediaForSource(kind, src) : null;
  const search = updateTestMediaSearch(window.location.search, media);
  const next = `${window.location.pathname}${search}${window.location.hash}`;
  const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  if (next !== current) history.replaceState(null, "", next);
};

export const isBundledTestVideoSource = (src: string | null | undefined) => {
  if (!src) return false;
  try {
    const normalizedSrc = new URL(src, window.location.href).href;
    return TEST_VIDEO_ASSETS.some(
      (assetSrc) => new URL(assetSrc, window.location.href).href === normalizedSrc,
    );
  } catch {
    return TEST_VIDEO_ASSETS.includes(src);
  }
};

export const TEST_IMAGE_OPTIONS = TEST_IMAGE_ASSETS.map((src) => ({
  value: src,
  label: basename(src),
}));
export const TEST_VIDEO_OPTIONS = TEST_VIDEO_ASSETS.map((src) => ({
  value: src,
  label: basename(src),
}));
export const cloneImageToCanvas = (
  image: CanvasImageSource & {
    width: number;
    height: number;
    naturalWidth?: number;
    naturalHeight?: number;
  },
) => {
  const width = image.naturalWidth || image.width;
  const height = image.naturalHeight || image.height;
  const canvas = createReadbackCanvas(width, height);
  const ctx = getReadbackContext(canvas);
  if (ctx) ctx.drawImage(image, 0, 0, width, height);
  return canvas;
};
