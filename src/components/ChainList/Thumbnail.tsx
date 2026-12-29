import { usePreviewColors, type PreviewColors } from "utils/previewColors";
import { frameTiming } from "utils/videoTiming";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { renderPreview } from "utils/renderPreview";
import type {
  FilterDefinition,
  FilterBranch,
  FilterMix,
  FilterOptionValues,
} from "@gyng/ditherer-filters";

type FilterEntry = { displayName: string; filter: FilterDefinition; category: string };

export type ThumbChainStep = {
  name: string;
  options?: Record<string, unknown> | undefined;
  mix?: FilterMix | undefined;
  branch?: FilterBranch | undefined;
};

type ThumbSource = HTMLImageElement | HTMLCanvasElement;
export type ThumbSize = { width: number; height: number };

// Crops to fill, so the picture keeps its proportions.
const drawThumbSource = (
  ctx: CanvasRenderingContext2D,
  source: ThumbSource,
  { width, height }: ThumbSize,
) => {
  const sourceWidth = source instanceof HTMLImageElement ? source.naturalWidth : source.width;
  const sourceHeight = source instanceof HTMLImageElement ? source.naturalHeight : source.height;
  if (!sourceWidth || !sourceHeight) return;
  const scale = Math.max(width / sourceWidth, height / sourceHeight);
  const drawWidth = sourceWidth * scale;
  const drawHeight = sourceHeight * scale;
  ctx.drawImage(source, (width - drawWidth) / 2, (height - drawHeight) / 2, drawWidth, drawHeight);
};

// Cache: Source → cacheKey → canvas. Invalidated automatically when the
// source is garbage-collected (WeakMap key).
const thumbCache = new WeakMap<object, Map<string, HTMLCanvasElement>>();

// Unfiltered, thumbnail-sized copy of each source, shown dimmed while a
// thumbnail waits in the render queue so the list never shows empty boxes.
const placeholderCache = new WeakMap<object, Map<number, string>>();
const placeholderUrl = (source: ThumbSource, size: ThumbSize): string => {
  const urls = placeholderCache.get(source) ?? new Map<number, string>();
  placeholderCache.set(source, urls);
  const cached = urls.get(size.width);
  if (cached !== undefined) return cached;
  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  let url = "";
  try {
    const ctx = canvas.getContext("2d");
    if (ctx) {
      drawThumbSource(ctx, source, size);
      url = canvas.toDataURL();
    }
  } catch {
    // A tainted source keeps the plain background.
  }
  urls.set(size.width, url);
  return url;
};

// Shared render queue: render one thumbnail at a time, yielding to the
// browser between each so the live preview and paint stay responsive.
type Task = { run: () => Promise<void>; cancelled: boolean };
const queue: Task[] = [];
let processing = false;

const scheduleNext = () => {
  const rIC = (
    window as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => void }
  ).requestIdleCallback;
  if (rIC) rIC(() => void processNext(), { timeout: 200 });
  else window.setTimeout(processNext, 0);
};

const processNext = async () => {
  let task = queue.shift();
  while (task?.cancelled) task = queue.shift();
  if (!task) {
    processing = false;
    return;
  }
  try {
    await task.run();
  } catch (err) {
    console.warn("Thumbnail render task threw:", err);
  }
  if (queue.length > 0) scheduleNext();
  else processing = false;
};

const enqueue = (run: () => Promise<void>) => {
  const task: Task = { run, cancelled: false };
  queue.push(task);
  if (!processing) {
    processing = true;
    scheduleNext();
  }
  return () => {
    task.cancelled = true;
  };
};

const resolveFilterOptions = (
  filter: Pick<FilterDefinition, "defaults" | "options">,
  overrideOptions?: FilterOptionValues,
): Record<string, unknown> => ({
  ...(filter.defaults || {}),
  ...(filter.options || {}),
  ...(overrideOptions || {}),
});

const renderThumbnail = async (
  chain: ThumbChainStep[],
  filterByName: Map<string, FilterEntry>,
  source: ThumbSource,
  size: ThumbSize,
  colors: PreviewColors,
): Promise<HTMLCanvasElement | null> => {
  const work = document.createElement("canvas");
  work.width = size.width;
  work.height = size.height;
  const ctx = work.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.imageSmoothingEnabled = true;
  drawThumbSource(ctx, source, size);

  let pipeline: HTMLCanvasElement;
  try {
    const drawing = renderPreview({
      input: work,
      colors,
      steps: chain.flatMap(({ name, options, mix, branch }) => {
        const match = filterByName.get(name);
        return match
          ? {
              name,
              filter: match.filter,
              options: resolveFilterOptions(
                match.filter,
                options as FilterOptionValues | undefined,
              ),
              mix: mix ?? null,
              branch,
            }
          : [];
      }),
      history: new Map(),
      ...frameTiming(source),
      frameIndex: 0,
      isAnimating: false,
      hasVideoInput: false,
    });
    pipeline = drawing instanceof Promise ? await drawing : drawing;
  } catch (err) {
    console.warn("Thumbnail render failed:", err);
    return null;
  }

  const out = document.createElement("canvas");
  out.width = size.width;
  out.height = size.height;
  const outCtx = out.getContext("2d");
  if (!outCtx) return null;
  outCtx.imageSmoothingEnabled = true;
  outCtx.drawImage(pipeline, 0, 0, size.width, size.height);
  return out;
};

type Props = {
  savedColors?: Partial<PreviewColors> | undefined;
  cacheKey: string;
  chain: ThumbChainStep[];
  filterByName: Map<string, FilterEntry>;
  source: ThumbSource | null;
  /** Rendered size. Keep the reference stable. */
  size: ThumbSize;
  className?: string | undefined;
  /** Shown until the picture is drawn. Defaults to the source, dimmed. */
  pending?: ReactNode;
};

// Lazy via IntersectionObserver, enqueued on the shared render queue, cached
// by (source, size, cacheKey).
export const Thumbnail = ({
  cacheKey,
  chain,
  filterByName,
  source,
  size,
  className,
  pending,
  savedColors,
}: Props) => {
  const colors = usePreviewColors(savedColors);
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const [rendered, setRendered] = useState<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!source) {
      setRendered(null);
      return;
    }
    const cache = thumbCache.get(source) || new Map<string, HTMLCanvasElement>();
    const sizedKey = `${size.width}x${size.height}:${Object.values(colors).join(",")}:${cacheKey}`;
    const cached = cache.get(sizedKey);
    if (cached) {
      setRendered(cached);
      return;
    }

    if (!wrapperRef.current) return;
    let cancelled = false;
    let dequeue: (() => void) | null = null;

    const doRender = async () => {
      if (cancelled) return;
      obs.disconnect();
      const canvas = await renderThumbnail(chain, filterByName, source, size, colors);
      if (!canvas) return;
      const existing = thumbCache.get(source) || new Map<string, HTMLCanvasElement>();
      existing.set(sizedKey, canvas);
      thumbCache.set(source, existing);
      if (!cancelled) setRendered(canvas);
    };

    const obs = new IntersectionObserver(
      ([entry]) => {
        // Leaving the view gives up the place in the queue, so scrolling far
        // renders what is on screen first.
        dequeue?.();
        dequeue = entry.isIntersecting ? enqueue(doRender) : null;
      },
      { rootMargin: "100px" },
    );
    obs.observe(wrapperRef.current);

    return () => {
      cancelled = true;
      obs.disconnect();
      dequeue?.();
    };
  }, [cacheKey, chain, filterByName, source, size, colors]);

  const dataUrl = useMemo(() => rendered?.toDataURL() ?? "", [rendered]);
  const hasPending = Boolean(pending);
  const pendingUrl = useMemo(
    () => (source && !hasPending ? placeholderUrl(source, size) : ""),
    [source, size, hasPending],
  );

  return (
    <div ref={wrapperRef} className={className} data-loaded={rendered ? "true" : "false"}>
      {rendered ? (
        // Its own element: reusing the placeholder's can leave Chrome showing the
        // old, dimmed picture.
        <img
          key="rendered"
          src={dataUrl}
          width={size.width}
          height={size.height}
          alt=""
          draggable={false}
        />
      ) : pending ? (
        pending
      ) : pendingUrl ? (
        <img
          key="placeholder"
          data-placeholder="true"
          src={pendingUrl}
          width={size.width}
          height={size.height}
          alt=""
          draggable={false}
        />
      ) : null}
    </div>
  );
};

export default Thumbnail;
